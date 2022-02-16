# Legal Document Intelligence Platform

Enterprise legal compliance platform featuring secure document management with OCR-powered metadata extraction, AI classification, and semantic search capabilities. Handles file versioning, audit trails, and automated workflow processing for legal firms.

## Features

- **Document Management**: Secure upload, storage, and organization of legal documents
- **OCR Processing**: Extract text from scanned documents using Tesseract.js
- **AI Classification**: Automatically categorize documents using OpenAI API
- **Semantic Search**: Advanced search capabilities powered by Elasticsearch
- **Version Control**: Track document changes and maintain audit trails
- **Workflow Automation**: Automated processing pipelines for legal compliance
- **Role-based Access**: Granular permissions and security controls
- **AWS S3 Integration**: Scalable cloud storage for document files

## Technology Stack

- **Frontend**: React 18, TypeScript, Material-UI
- **Backend**: Node.js, Express.js, TypeScript
- **Database**: PostgreSQL, Redis (caching)
- **Search**: Elasticsearch
- **OCR**: Tesseract.js
- **AI**: OpenAI API
- **Storage**: AWS S3
- **Containerization**: Docker, Docker Compose
- **Testing**: Jest, Supertest

## Prerequisites

- Node.js (v18.0.0 or higher)
- PostgreSQL (v13 or higher)
- Redis (v6 or higher)
- Elasticsearch (v8.0 or higher)
- Docker & Docker Compose
- AWS Account (for S3 storage)
- OpenAI API Key

## Installation

1. Clone the repository:
bash
git clone https://github.com/your-org/legal-document-intelligence-platform.git
cd legal-document-intelligence-platform


2. Install dependencies:
bash
npm install
cd client && npm install && cd ..


3. Set up environment variables:
bash
cp .env.example .env
# Edit .env with your configuration


4. Start services with Docker:
bash
docker-compose up -d


5. Run database migrations:
bash
npm run db:migrate
npm run db:seed


6. Start the development server:
bash
npm run dev


The application will be available at:
- Frontend: http://localhost:3000
- Backend API: http://localhost:8080
- Elasticsearch: http://localhost:9200

## Environment Variables

env
# Database
DATABASE_URL=postgresql://user:password@localhost:5432/legal_platform
REDIS_URL=redis://localhost:6379

# Elasticsearch
ELASTICSEARCH_URL=http://localhost:9200

# AWS S3
AWS_ACCESS_KEY_ID=your_access_key
AWS_SECRET_ACCESS_KEY=your_secret_key
AWS_REGION=us-east-1
S3_BUCKET_NAME=legal-docs-bucket

# OpenAI
OPENAI_API_KEY=your_openai_api_key

# Security
JWT_SECRET=your_jwt_secret
BCRYPT_ROUNDS=12

# Server
PORT=8080
NODE_ENV=development


## API Documentation

### Authentication
bash
# Login
POST /api/auth/login
{
  "email": "user@example.com",
  "password": "password"
}

# Register
POST /api/auth/register
{
  "email": "user@example.com",
  "password": "password",
  "firstName": "John",
  "lastName": "Doe",
  "role": "lawyer"
}


### Documents
bash
# Upload document
POST /api/documents/upload
# Multipart form with file and metadata

# Get documents
GET /api/documents?page=1&limit=20&category=contract

# Search documents
GET /api/documents/search?q=employment%20contract&page=1

# Get document by ID
GET /api/documents/:id

# Update document
PUT /api/documents/:id


## Testing

bash
# Run all tests
npm test

# Run tests in watch mode
npm run test:watch

# Generate coverage report
npm run test:coverage


## Deployment

### Docker Production Build
bash
# Build production image
npm run docker:build

# Run with docker-compose
docker-compose -f docker-compose.prod.yml up -d


### AWS Deployment
1. Set up RDS PostgreSQL instance
2. Configure ElastiCache for Redis
3. Set up Elasticsearch Service
4. Deploy using ECS or EKS
5. Configure ALB and security groups

## Contributing

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/amazing-feature`)
3. Commit your changes (`git commit -m 'Add some amazing feature'`)
4. Push to the branch (`git push origin feature/amazing-feature`)
5. Open a Pull Request

## License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

## Support

For support, email support@legal-platform.com or create an issue in the GitHub repository.