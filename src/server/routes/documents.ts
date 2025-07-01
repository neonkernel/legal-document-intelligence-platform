import express from 'express';
import multer from 'multer';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';
import { config } from '../config/environment';
import { logger } from '../utils/logger';
import { query, transaction } from '../database/connection';
import { s3Service } from '../services/s3Service';
import { ocrService } from '../services/ocrService';
import { aiService } from '../services/aiService';
import { elasticsearchService } from '../services/elasticsearch';
import { authorize } from '../middleware/authorization';
import { validateRequest } from '../middleware/validation';
import { documentSchemas } from '../schemas/documentSchemas';
import { AuthenticatedRequest } from '../types/auth';

const router = express.Router();

// Configure multer for file uploads
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 50 * 1024 * 1024, // 50MB
  },
  fileFilter: (req, file, cb) => {
    const allowedTypes = config.allowedFileTypes;
    const fileExt = path.extname(file.originalname).toLowerCase().substring(1);
    
    if (allowedTypes.includes(fileExt)) {
      cb(null, true);
    } else {
      cb(new Error(`File type .${fileExt} is not allowed. Allowed types: ${allowedTypes.join(', ')}`));
    }
  }
});

/**
 * POST /api/documents/upload
 * Upload a new document
 */
router.post('/upload', 
  upload.single('file'),
  validateRequest(documentSchemas.upload),
  async (req: AuthenticatedRequest, res) => {
    const startTime = Date.now();
    
    try {
      if (!req.file) {
        return res.status(400).json({
          error: 'No file provided'
        });
      }

      const { title, description, tags } = req.body;
      const userId = req.user!.id;
      const fileId = uuidv4();
      const fileName = req.file.originalname;
      const fileSize = req.file.size;
      const mimeType = req.file.mimetype;

      logger.info('Starting document upload process', {
        fileId,
        fileName,
        fileSize,
        userId
      });

      // Upload file to S3
      const s3Key = await s3Service.uploadFile(
        req.file.buffer,
        `documents/${userId}/${fileId}/${fileName}`,
        mimeType
      );

      // Extract text using OCR if it's an image
      let extractedText = '';
      let ocrConfidence = 0;
      
      if (mimeType.startsWith('image/')) {
        try {
          const ocrResult = await ocrService.extractTextFromImage(req.file.buffer, mimeType);
          extractedText = ocrResult.text;
          ocrConfidence = ocrResult.confidence;
          
          logger.info('OCR extraction completed', {
            fileId,
            textLength: extractedText.length,
            confidence: ocrConfidence
          });
        } catch (error) {
          logger.warn('OCR extraction failed, continuing without text:', error);
        }
      }

      // Use transaction for database operations
      const result = await transaction(async (client) => {
        // Insert document record
        const insertResult = await client.query(`
          INSERT INTO documents (
            id, title, description, file_name, file_size, mime_type,
            s3_key, extracted_text, ocr_confidence, uploaded_by, tags, status
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
          RETURNING *
        `, [
          fileId,
          title || fileName,
          description,
          fileName,
          fileSize,
          mimeType,
          s3Key,
          extractedText,
          ocrConfidence,
          userId,
          tags ? JSON.stringify(tags.split(',').map((t: string) => t.trim())) : null,
          'processing'
        ]);

        const document = insertResult.rows[0];

        // Create audit log entry
        await client.query(`
          INSERT INTO audit_logs (document_id, user_id, action, details)
          VALUES ($1, $2, $3, $4)
        `, [
          fileId,
          userId,
          'document_uploaded',
          JSON.stringify({ fileName, fileSize, mimeType })
        ]);

        return document;
      });

      // Perform AI processing asynchronously
      setImmediate(async () => {
        try {
          if (extractedText) {
            // Classify document
            const classification = await aiService.classifyDocument(extractedText, fileName);
            
            // Generate summary
            const summary = await aiService.generateSummary(extractedText, fileName);
            
            // Extract entities
            const entities = await aiService.extractEntities(extractedText);
            
            // Generate semantic embedding
            const embedding = await aiService.generateSemanticEmbedding(extractedText);

            // Update document with AI analysis
            await query(`
              UPDATE documents SET
                category = $1,
                subcategory = $2,
                ai_confidence = $3,
                summary = $4,
                key_points = $5,
                extracted_entities = $6,
                embedding = $7,
                status = $8,
                processed_at = NOW()
              WHERE id = $9
            `, [
              classification.category,
              classification.subcategory,
              classification.confidence,
              summary.summary,
              JSON.stringify(summary.keyPoints),
              JSON.stringify(entities),
              JSON.stringify(embedding),
              'processed',
              fileId
            ]);

            // Index in Elasticsearch
            await elasticsearchService.indexDocument({
              title: title || fileName,
              content: extractedText,
              category: classification.category,
              subcategory: classification.subcategory,
              uploadedBy: userId,
              uploadedAt: result.uploaded_at,
              fileType: path.extname(fileName).substring(1),
              fileSize,
              extractedEntities: entities,
              embedding,
              tags: tags ? tags.split(',').map((t: string) => t.trim()) : [],
              status: 'processed'
            });

            logger.info('Document processing completed', {
              fileId,
              category: classification.category,
              confidence: classification.confidence,
              processingTime: Date.now() - startTime
            });
          }
        } catch (error) {
          logger.error('Document processing failed:', {
            fileId,
            error: error instanceof Error ? error.message : String(error)
          });
          
          // Update status to failed
          await query(
            'UPDATE documents SET status = $1, error_message = $2 WHERE id = $3',
            ['failed', error instanceof Error ? error.message : String(error), fileId]
          );
        }
      });

      res.status(201).json({
        message: 'Document uploaded successfully',
        document: {
          id: result.id,
          title: result.title,
          description: result.description,
          fileName: result.file_name,
          fileSize: result.file_size,
          mimeType: result.mime_type,
          uploadedAt: result.uploaded_at,
          status: result.status
        }
      });

    } catch (error) {
      logger.error('Document upload failed:', {
        error: error instanceof Error ? error.message : String(error),
        userId: req.user?.id,
        fileName: req.file?.originalname
      });
      
      res.status(500).json({
        error: 'Document upload failed',
        details: error instanceof Error ? error.message : String(error)
      });
    }
  }
);

/**
 * GET /api/documents
 * Get user's documents with pagination and filtering
 */
router.get('/', async (req: AuthenticatedRequest, res) => {
  try {
    const {
      page = '1',
      limit = '20',
      category,
      status,
      search,
      sortBy = 'uploaded_at',
      sortOrder = 'desc'
    } = req.query as Record<string, string>;

    const userId = req.user!.id;
    const offset = (parseInt(page) - 1) * parseInt(limit);

    let whereClause = 'WHERE uploaded_by = $1';
    const queryParams: any[] = [userId];
    let paramCount = 1;

    if (category) {
      paramCount++;
      whereClause += ` AND category = $${paramCount}`;
      queryParams.push(category);
    }

    if (status) {
      paramCount++;
      whereClause += ` AND status = $${paramCount}`;
      queryParams.push(status);
    }

    if (search) {
      paramCount++;
      whereClause += ` AND (title ILIKE $${paramCount} OR description ILIKE $${paramCount})`;
      queryParams.push(`%${search}%`);
    }

    const validSortFields = ['uploaded_at', 'title', 'file_size', 'category'];
    const sortField = validSortFields.includes(sortBy) ? sortBy : 'uploaded_at';
    const orderDirection = sortOrder.toUpperCase() === 'ASC' ? 'ASC' : 'DESC';

    // Get total count
    const countResult = await query(
      `SELECT COUNT(*) as total FROM documents ${whereClause}`,
      queryParams
    );
    const total = parseInt(countResult.rows[0].total);

    // Get documents
    const documentsResult = await query(`
      SELECT 
        id, title, description, file_name, file_size, mime_type,
        category, subcategory, status, uploaded_at, processed_at,
        ai_confidence, tags
      FROM documents
      ${whereClause}
      ORDER BY ${sortField} ${orderDirection}
      LIMIT $${paramCount + 1} OFFSET $${paramCount + 2}
    `, [...queryParams, parseInt(limit), offset]);

    const documents = documentsResult.rows.map(doc => ({
      ...doc,
      tags: doc.tags ? JSON.parse(doc.tags) : []
    }));

    const totalPages = Math.ceil(total / parseInt(limit));

    res.json({
      documents,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        totalPages
      }
    });

  } catch (error) {
    logger.error('Failed to fetch documents:', error);
    res.status(500).json({
      error: 'Failed to fetch documents'
    });
  }
});

/**
 * GET /api/documents/:id
 * Get document by ID
 */
router.get('/:id', async (req: AuthenticatedRequest, res) => {
  try {
    const { id } = req.params;
    const userId = req.user!.id;

    const result = await query(`
      SELECT 
        d.*,
        u.first_name || ' ' || u.last_name as uploaded_by_name
      FROM documents d
      JOIN users u ON d.uploaded_by = u.id
      WHERE d.id = $1 AND d.uploaded_by = $2
    `, [id, userId]);

    if (result.rows.length === 0) {
      return res.status(404).json({
        error: 'Document not found'
      });
    }

    const document = result.rows[0];
    
    // Parse JSON fields
    if (document.key_points) {
      document.key_points = JSON.parse(document.key_points);
    }
    if (document.extracted_entities) {
      document.extracted_entities = JSON.parse(document.extracted_entities);
    }
    if (document.tags) {
      document.tags = JSON.parse(document.tags);
    }