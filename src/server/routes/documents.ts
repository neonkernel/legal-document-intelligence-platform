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