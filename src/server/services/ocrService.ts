import { createWorker, Worker } from 'tesseract.js';
import sharp from 'sharp';
import { logger } from '../utils/logger';
import { config } from '../config/environment';

interface OCRResult {
  text: string;
  confidence: number;
  words: Array<{
    text: string;
    confidence: number;
    bbox: {
      x0: number;
      y0: number;
      x1: number;
      y1: number;
    };
  }>;
}

class OCRService {
  private workers: Map<string, Worker> = new Map();
  private readonly maxWorkers = 3;
  private workerQueue: string[] = [];

  private async getWorker(): Promise<Worker> {
    // Reuse existing worker if available
    if (this.workerQueue.length > 0) {
      const workerId = this.workerQueue.shift()!;
      const worker = this.workers.get(workerId);
      if (worker) {
        return worker;
      }
    }

    // Create new worker if under limit
    if (this.workers.size < this.maxWorkers) {
      const workerId = `worker_${Date.now()}_${Math.random()}`;
      const worker = await this.createNewWorker();
      this.workers.set(workerId, worker);
      return worker;
    }

    // Wait for a worker to become available
    return new Promise((resolve) => {
      const checkForWorker = () => {
        if (this.workerQueue.length > 0) {
          const workerId = this.workerQueue.shift()!;
          const worker = this.workers.get(workerId);
          if (worker) {
            resolve(worker);
            return;
          }
        }
        setTimeout(checkForWorker, 100);
      };
      checkForWorker();
    });
  }

  private async createNewWorker(): Promise<Worker> {
    const worker = await createWorker(config.tesseractLang, 1, {
      logger: (m) => {
        if (m.status === 'recognizing text') {
          logger.debug(`OCR Progress: ${Math.round(m.progress * 100)}%`);
        }
      }
    });

    await worker.setParameters({
      tessedit_char_whitelist: '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz .,!?@#$%^&*()[]{}|\\:;\"/\'`~_+-=<>',
      preserve_interword_spaces: '1',
      tessedit_pageseg_mode: '1' // Automatic page segmentation with OSD
    });

    return worker;
  }

  private releaseWorker(worker: Worker): void {
    // Find the worker ID and add it back to the queue
    for (const [workerId, w] of this.workers.entries()) {
      if (w === worker) {
        this.workerQueue.push(workerId);
        break;
      }
    }
  }

  public async extractTextFromImage(buffer: Buffer, mimeType: string): Promise<OCRResult> {
    const startTime = Date.now();
    logger.info('Starting OCR extraction', { mimeType, bufferSize: buffer.length });

    try {
      // Preprocess image for better OCR accuracy
      const processedBuffer = await this.preprocessImage(buffer, mimeType);
      
      const worker = await this.getWorker();
      
      try {
        const { data } = await worker.recognize(processedBuffer);
        
        // Filter results by confidence threshold
        const filteredWords = data.words.filter(
          word => word.confidence >= config.ocrConfidenceThreshold
        );

        const result: OCRResult = {
          text: data.text.trim(),
          confidence: data.confidence,
          words: filteredWords.map(word => ({
            text: word.text,
            confidence: word.confidence,
            bbox: {
              x0: word.bbox.x0,
              y0: word.bbox.y0,
              x1: word.bbox.x1,
              y1: word.bbox.y1
            }
          }))
        };

        const processingTime = Date.now() - startTime;
        logger.info('OCR extraction completed', {
          processingTime: `${processingTime}ms`,
          confidence: result.confidence,
          textLength: result.text.length,
          wordsExtracted: result.words.length
        });

        return result;
      } finally {
        this.releaseWorker(worker);
      }
    } catch (error) {
      logger.error('OCR extraction failed:', {
        error: error instanceof Error ? error.message : String(error),
        mimeType,
        bufferSize: buffer.length
      });
      throw new Error(`OCR extraction failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private async preprocessImage(buffer: Buffer, mimeType: string): Promise<Buffer> {
    try {
      // Convert to grayscale and enhance contrast for better OCR
      const processedBuffer = await sharp(buffer)
        .grayscale()
        .normalize() // Auto-enhance contrast
        .sharpen() // Sharpen text
        .png() // Convert to PNG for consistent processing
        .toBuffer();

      logger.debug('Image preprocessing completed', {
        originalSize: buffer.length,
        processedSize: processedBuffer.length,
        mimeType
      });

      return processedBuffer;
    } catch (error) {
      logger.warn('Image preprocessing failed, using original buffer:', error);
      return buffer;
    }
  }

  public async extractTextFromPDF(buffer: Buffer): Promise<OCRResult> {
    // For PDF files, we would typically use pdf2pic or similar to convert to images first
    // This is a simplified implementation that assumes the PDF is already converted to an image
    logger.info('Processing PDF for OCR extraction');
    
    try {
      return await this.extractTextFromImage(buffer, 'application/pdf');
    } catch (error) {
      logger.error('PDF OCR extraction failed:', error);
      throw new Error(`PDF OCR extraction failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  public async cleanup(): Promise<void> {
    logger.info('Cleaning up OCR workers');
    
    const terminationPromises = Array.from(this.workers.values()).map(worker => 
      worker.terminate()
    );
    
    await Promise.all(terminationPromises);
    
    this.workers.clear();
    this.workerQueue.length = 0;
    
    logger.info('OCR service cleanup completed');
  }

  public getStats(): { activeWorkers: number; queuedWorkers: number } {
    return {
      activeWorkers: this.workers.size,
      queuedWorkers: this.workerQueue.length
    };
  }
}

export const ocrService = new OCRService();

// Cleanup on process exit
process.on('SIGTERM', () => ocrService.cleanup());
process.on('SIGINT', () => ocrService.cleanup());

export default ocrService;
