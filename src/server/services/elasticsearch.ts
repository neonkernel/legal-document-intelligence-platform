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
              tokenizer: 'standard',
              filter: [
                'lowercase',
                'stop',
                'porter_stem'
              ]
            }
          }
        }
      }
    };

    await this.client.indices.create({
      index: this.indexName,
      body: indexMapping
    });
  }

  public async indexDocument(documentData: any): Promise<string> {
    try {
      const response = await this.client.index({
        index: this.indexName,
        body: documentData,
        refresh: 'true' // Make document immediately searchable
      });

      logger.info('Document indexed successfully', {
        documentId: response.body._id,
        title: documentData.title
      });

      return response.body._id;
    } catch (error) {
      logger.error('Failed to index document:', {
        error: error instanceof Error ? error.message : String(error),
        documentTitle: documentData.title
      });
      throw error;
    }
  }

  public async searchDocuments(options: SearchOptions): Promise<{
    documents: DocumentSearchResult[];
    total: number;
    page: number;
    totalPages: number;
  }> {
    const {
      query,
      category,
      subcategory,
      dateFrom,
      dateTo,
      uploadedBy,
      page = 1,
      limit = 20,
      sortBy = 'relevance',
      sortOrder = 'desc'
    } = options;

    try {
      const searchBody: any = {
        query: {
          bool: {
            must: [
              {
                multi_match: {
                  query: query,
                  fields: ['title^2', 'content', 'extractedEntities.*'],
                  type: 'best_fields',
                  fuzziness: 'AUTO'
                }
              }
            ],
            filter: []
          }
        },
        highlight: {
          fields: {
            title: {},
            content: {
              fragment_size: 200,
              number_of_fragments: 3
            }
          }
        },
        from: (page - 1) * limit,
        size: limit
      };

      // Add filters
      if (category) {
        searchBody.query.bool.filter.push({ term: { category } });
      }
      if (subcategory) {
        searchBody.query.bool.filter.push({ term: { subcategory } });
      }
      if (uploadedBy) {
        searchBody.query.bool.filter.push({ term: { uploadedBy } });
      }
      if (dateFrom || dateTo) {
        const dateRange: any = {};
        if (dateFrom) dateRange.gte = dateFrom;
        if (dateTo) dateRange.lte = dateTo;
        searchBody.query.bool.filter.push({
          range: { uploadedAt: dateRange }
        });
      }

      // Add sorting
      if (sortBy !== 'relevance') {
        searchBody.sort = [];
        switch (sortBy) {
          case 'date':
            searchBody.sort.push({ uploadedAt: { order: sortOrder } });
            break;
          case 'title':
            searchBody.sort.push({ 'title.keyword': { order: sortOrder } });
            break;
        }
      }

      const response = await this.client.search({
        index: this.indexName,
        body: searchBody
      });

      const hits = response.body.hits;
      const documents: DocumentSearchResult[] = hits.hits.map((hit: any) => ({
        id: hit._id,
        title: hit._source.title,
        content: hit._source.content,
        category: hit._source.category,
        subcategory: hit._source.subcategory,
        uploadedBy: hit._source.uploadedBy,
        uploadedAt: hit._source.uploadedAt,
        score: hit._score,
        highlights: hit.highlight
      }));

      const total = hits.total.value;
      const totalPages = Math.ceil(total / limit);

      logger.info('Document search completed', {
        query,
        total,
        page,
        resultsCount: documents.length
      });

      return {
        documents,
        total,
        page,
        totalPages
      };
    } catch (error) {
      logger.error('Document search failed:', {
        query,
        error: error instanceof Error ? error.message : String(error)
      });
      throw error;
    }
  }

  public async semanticSearch(embedding: number[], options: Omit<SearchOptions, 'query'>): Promise<{
    documents: DocumentSearchResult[];
    total: number;
    page: number;
    totalPages: number;
  }> {
    const { page = 1, limit = 20 } = options;

    try {
      const searchBody = {
        knn: {
          field: 'embedding',
          query_vector: embedding,
          k: limit,
          num_candidates: limit * 10
        },
        from: (page - 1) * limit,
        size: limit
      };

      const response = await this.client.search({
        index: this.indexName,
        body: searchBody
      });

      const hits = response.body.hits;
      const documents: DocumentSearchResult[] = hits.hits.map((hit: any) => ({
        id: hit._id,
        title: hit._source.title,
        content: hit._source.content.substring(0, 500) + '...',
        category: hit._source.category,
        subcategory: hit._source.subcategory,
        uploadedBy: hit._source.uploadedBy,
        uploadedAt: hit._source.uploadedAt,
        score: hit._score
      }));

      const total = hits.total.value;
      const totalPages = Math.ceil(total / limit);

      logger.info('Semantic search completed', {
        total,
        page,
        resultsCount: documents.length
      });

      return {
        documents,
        total,
        page,
        totalPages
      };
    } catch (error) {
      logger.error('Semantic search failed:', error);
      throw error;
    }
  }

  public async deleteDocument(documentId: string): Promise<void> {
    try {
      await this.client.delete({
        index: this.indexName,
        id: documentId,
        refresh: 'true'
      });

      logger.info('Document deleted from Elasticsearch', { documentId });
    } catch (error) {
      logger.error('Failed to delete document from Elasticsearch:', {
        documentId,
        error: error instanceof Error ? error.message : String(error)
      });
      throw error;
    }
  }

  public async updateDocument(documentId: string, updateData: Partial<any>): Promise<void> {
    try {
      await this.client.update({
        index: this.indexName,
        id: documentId,
        body: {
          doc: updateData
        },
        refresh: 'true'
      });

      logger.info('Document updated in Elasticsearch', { documentId });
    } catch (error) {
      logger.error('Failed to update document in Elasticsearch:', {
        documentId,
        error: error instanceof Error ? error.message : String(error)
      });
      throw error;
    }
  }

  public async getAggregations(): Promise<any> {
    try {
      const response = await this.client.search({
        index: this.indexName,
        body: {
          size: 0,
          aggs: {
            categories: {
              terms: {
                field: 'category',
                size: 20
              }
            },
            upload_timeline: {
              date_histogram: {
                field: 'uploadedAt',
                calendar_interval: 'month'
              }
            },
            file_types: {
              terms: {
                field: 'fileType',
                size: 10
              }
            }
          }
        }
      });

      return response.body.aggregations;
    } catch (error) {
      logger.error('Failed to get aggregations:', error);
      throw error;
    }
  }
}

const elasticsearchService = new ElasticsearchService();

export const connectElasticsearch = async (): Promise<void> => {
  await elasticsearchService.connect();
};

export { elasticsearchService };
export default elasticsearchService;