import { Client } from '@elastic/elasticsearch';
import { config } from '../config/environment';
import { logger } from '../utils/logger';

interface DocumentSearchResult {
  id: string;
  title: string;
  content: string;
  category: string;
  subcategory?: string;
  uploadedBy: string;
  uploadedAt: string;
  score: number;
  highlights?: {
    content?: string[];
    title?: string[];
  };
}

interface SearchOptions {
  query: string;
  category?: string;
  subcategory?: string;
  dateFrom?: string;
  dateTo?: string;
  uploadedBy?: string;
  page?: number;
  limit?: number;
  sortBy?: 'relevance' | 'date' | 'title';
  sortOrder?: 'asc' | 'desc';
}

class ElasticsearchService {
  private client: Client;
  private indexName: string;

  constructor() {
    this.client = new Client({
      node: config.elasticsearchUrl,
      maxRetries: 3,
      requestTimeout: 60000,
      sniffOnStart: false
    });
    this.indexName = config.elasticsearchIndex;
  }

  public async connect(): Promise<void> {
    try {
      const health = await this.client.cluster.health();
      logger.info('Elasticsearch cluster health:', health.status);
      
      await this.ensureIndex();
      
      logger.info('Elasticsearch service initialized successfully');
    } catch (error) {
      logger.error('Failed to connect to Elasticsearch:', error);
      throw error;
    }
  }

  private async ensureIndex(): Promise<void> {
    try {
      const { body: exists } = await this.client.indices.exists({
        index: this.indexName
      });

      if (!exists) {
        await this.createIndex();
        logger.info(`Created Elasticsearch index: ${this.indexName}`);
      } else {
        logger.info(`Elasticsearch index exists: ${this.indexName}`);
      }
    } catch (error) {
      logger.error('Error checking/creating index:', error);
      throw error;
    }
  }

  private async createIndex(): Promise<void> {
    const indexMapping = {
      mappings: {
        properties: {
          title: {
            type: 'text',
            analyzer: 'standard',
            fields: {
              keyword: {
                type: 'keyword',
                ignore_above: 256
              }
            }
          },
          content: {
            type: 'text',
            analyzer: 'standard'
          },
          category: {
            type: 'keyword'
          },
          subcategory: {
            type: 'keyword'
          },
          uploadedBy: {
            type: 'keyword'
          },
          uploadedAt: {
            type: 'date'
          },
          fileType: {
            type: 'keyword'
          },
          fileSize: {
            type: 'long'
          },
          extractedEntities: {
            properties: {
              people: {
                type: 'keyword'
              },
              organizations: {
                type: 'keyword'
              },
              locations: {
                type: 'keyword'
              },
              dates: {
                type: 'keyword'
              },
              amounts: {
                type: 'keyword'
              },
              legalTerms: {
                type: 'keyword'
              }
            }
          },
          embedding: {
            type: 'dense_vector',
            dims: 1536 // OpenAI text-embedding-3-small dimensions
          },
          tags: {
            type: 'keyword'
          },
          status: {
            type: 'keyword'
          }
        }
      },
      settings: {
        number_of_shards: 1,
        number_of_replicas: 0,
        analysis: {
          analyzer: {
            legal_analyzer: {