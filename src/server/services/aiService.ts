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