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