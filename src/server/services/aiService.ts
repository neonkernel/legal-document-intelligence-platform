import OpenAI from 'openai';
import { config } from '../config/environment';
import { logger } from '../utils/logger';

interface DocumentClassification {
  category: string;
  subcategory?: string;
  confidence: number;
  reasoning: string;
}

interface DocumentSummary {
  summary: string;
  keyPoints: string[];
  parties: string[];
  dates: string[];
  amounts: string[];
}

interface EntityExtraction {
  people: string[];
  organizations: string[];
  locations: string[];
  dates: string[];
  amounts: string[];
  legalTerms: string[];
}

class AIService {
  private openai: OpenAI;

  constructor() {
    this.openai = new OpenAI({
      apiKey: config.openaiApiKey
    });
  }

  public async classifyDocument(text: string, fileName: string): Promise<DocumentClassification> {
    logger.info('Starting document classification', { fileName, textLength: text.length });

    try {
      const prompt = `
Analyze the following legal document and classify it into the most appropriate category.

Document filename: ${fileName}
Document text: ${text.substring(0, 4000)}...

Please classify this document into one of the following categories:
- Contract
- Legal Brief
- Court Filing
- Compliance Document
- Corporate Document
- Litigation Document
- Intellectual Property
- Real Estate Document
- Employment Document
- Other

For subcategories, consider more specific types like:
- Employment Agreement, Purchase Agreement, NDA (for Contracts)
- Motion to Dismiss, Complaint, Answer (for Court Filings)
- Privacy Policy, Terms of Service (for Compliance)
- Articles of Incorporation, Bylaws (for Corporate)
- Patent Application, Trademark Filing (for IP)

Provide your response in JSON format with the following structure:
{
  "category": "main category",
  "subcategory": "specific subcategory if applicable",
  "confidence": confidence_score_0_to_100,
  "reasoning": "brief explanation of classification reasoning"
}
`;

      const completion = await this.openai.chat.completions.create({
        model: config.openaiModel,
        messages: [
          {
            role: 'system',
            content: 'You are a legal document analysis expert. Classify documents accurately based on their content and legal significance.'
          },
          {
            role: 'user',
            content: prompt
          }
        ],
        temperature: 0.1,
        max_tokens: 500
      });

      const responseContent = completion.choices[0].message.content;
      if (!responseContent) {
        throw new Error('No response content from OpenAI');
      }

      const classification = JSON.parse(responseContent) as DocumentClassification;
      
      logger.info('Document classification completed', {
        fileName,
        category: classification.category,
        subcategory: classification.subcategory,
        confidence: classification.confidence
      });

      return classification;
    } catch (error) {
      logger.error('Document classification failed:', {
        fileName,
        error: error instanceof Error ? error.message : String(error)
      });
      
      // Return default classification on error
      return {
        category: 'Other',
        confidence: 0,
        reasoning: 'Classification failed due to processing error'
      };
    }
  }

  public async generateSummary(text: string, fileName: string): Promise<DocumentSummary> {
    logger.info('Starting document summarization', { fileName, textLength: text.length });

    try {
      const prompt = `
Analyze the following legal document and provide a comprehensive summary.

Document: ${fileName}
Text: ${text.substring(0, 8000)}...

Provide a detailed analysis in JSON format:
{
  "summary": "2-3 paragraph summary of the document",
  "keyPoints": ["list of 3-5 key points or provisions"],
  "parties": ["list of parties mentioned in the document"],
  "dates": ["list of important dates mentioned"],
  "amounts": ["list of monetary amounts or financial terms"]
}

Focus on legal significance, obligations, rights, and important terms.
`;

      const completion = await this.openai.chat.completions.create({
        model: config.openaiModel,
        messages: [
          {
            role: 'system',
            content: 'You are a legal document analyst. Provide accurate, detailed summaries focusing on legal implications and key provisions.'
          },
          {
            role: 'user',
            content: prompt
          }
        ],
        temperature: 0.2,
        max_tokens: 1500
      });

      const responseContent = completion.choices[0].message.content;
      if (!responseContent) {
        throw new Error('No response content from OpenAI');
      }

      const summary = JSON.parse(responseContent) as DocumentSummary;
      
      logger.info('Document summarization completed', {
        fileName,
        summaryLength: summary.summary.length,
        keyPointsCount: summary.keyPoints.length
      });

      return summary;
    } catch (error) {
      logger.error('Document summarization failed:', {
        fileName,
        error: error instanceof Error ? error.message : String(error)
      });
      
      throw new Error(`Summarization failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  public async extractEntities(text: string): Promise<EntityExtraction> {
    logger.info('Starting entity extraction', { textLength: text.length });

    try {
      const prompt = `
Extract key entities from this legal document text.

Text: ${text.substring(0, 6000)}...

Extract and categorize entities in JSON format:
{
  "people": ["names of individuals"],
  "organizations": ["company names, law firms, institutions"],
  "locations": ["addresses, cities, states, countries"],
  "dates": ["dates in various formats"],
  "amounts": ["monetary amounts, percentages, quantities"],
  "legalTerms": ["important legal terms, clauses, references"]
}

Focus on accuracy and relevance. Include variations of the same entity only once.
`;

      const completion = await this.openai.chat.completions.create({
        model: config.openaiModel,
        messages: [
          {
            role: 'system',
            content: 'You are an expert in legal document analysis and named entity recognition. Extract relevant entities accurately.'
          },
          {
            role: 'user',
            content: prompt
          }
        ],
        temperature: 0.1,
        max_tokens: 1000
      });

      const responseContent = completion.choices[0].message.content;
      if (!responseContent) {
        throw new Error('No response content from OpenAI');
      }

      const entities = JSON.parse(responseContent) as EntityExtraction;
      
      logger.info('Entity extraction completed', {
        peopleCount: entities.people.length,
        organizationsCount: entities.organizations.length,
        locationsCount: entities.locations.length,
        datesCount: entities.dates.length,
        amountsCount: entities.amounts.length,
        legalTermsCount: entities.legalTerms.length
      });

      return entities;
    } catch (error) {
      logger.error('Entity extraction failed:', {
        error: error instanceof Error ? error.message : String(error)
      });
      
      throw new Error(`Entity extraction failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  public async generateSemanticEmbedding(text: string): Promise<number[]> {
    try {
      // Use a smaller chunk for embedding to stay within token limits
      const textChunk = text.substring(0, 8000);
      
      const response = await this.openai.embeddings.create({
        model: 'text-embedding-3-small',
        input: textChunk
      });

      return response.data[0].embedding;
    } catch (error) {
      logger.error('Embedding generation failed:', error);
      throw new Error(`Embedding generation failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

export const aiService = new AIService();
export default aiService;
