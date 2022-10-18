import dotenv from 'dotenv';
import path from 'path';

// Load environment variables
dotenv.config();

interface Config {
  nodeEnv: string;
  port: number;
  databaseUrl: string;
  redisUrl: string;
  elasticsearchUrl: string;
  elasticsearchIndex: string;
  jwtSecret: string;
  bcryptRounds: number;
  corsOrigin: string;
  awsAccessKeyId: string;
  awsSecretAccessKey: string;
  awsRegion: string;
  s3BucketName: string;
  openaiApiKey: string;
  openaiModel: string;
  maxFileSize: string;
  allowedFileTypes: string[];
  tesseractLang: string;
  ocrConfidenceThreshold: number;
  rateLimitWindowMs: number;
  rateLimitMaxRequests: number;
  logLevel: string;