# Judy Healthcare Chatbot UI

A full-stack healthcare chatbot web application built with modern web technologies and cloud-based AI services.

This project is **based on an open-source healthcare chatbot repository** and has been **extended, adapted, and restructured** for learning, experimentation, and job-oriented demonstration purposes.

---

## 🔍 Project Background

The original open-source project provides a flexible foundation for building a healthcare-oriented conversational AI system.  
My work focuses on **understanding a production-style codebase** and extending it with additional configuration, integration, and system-level improvements.

This repository demonstrates how a real-world AI-enabled web application can integrate:
- A modern frontend framework
- Backend API orchestration
- Cloud-based inference services
- Secure environment and credential management

---

## 🛠 Tech Stack

### Frontend
- React
- Next.js (App Router)
- TypeScript
- Tailwind CSS

### Backend / API
- Next.js API Routes
- REST-style endpoints
- Cloud integrations:
  - AWS S3 (pre-signed uploads)
  - AWS SageMaker inference endpoints
  - External R-based inference services

### AI & Data
- Multi-LLM support (OpenAI, Azure OpenAI, Anthropic, Gemini, Mistral, Groq)
- Context-aware chat with document retrieval
- Secure API key handling via environment variables

### Tooling
- Git & GitHub
- Husky (pre-commit hooks)
- Jest / Playwright (testing setup)
- Environment configuration using `.env.local`

---

## 👤 My Contributions

My primary focus in this project includes:

- Working with an existing **large, production-style full-stack codebase**
- Understanding and extending **Next.js App Router** and API routes
- Integrating **cloud-based inference workflows**, including file upload and prediction APIs
- Managing **environment-based configuration** for multiple AI providers
- Refactoring and organizing project structure for better readability and maintainability
- Ensuring the repository is **safe for public release** (no secrets or credentials committed)

Through this work, I strengthened my ability to:
- Read and adapt unfamiliar codebases efficiently
- Connect frontend UI with backend services and cloud infrastructure
- Think about system design, security, and scalability in practice

---

## 🚀 Running the Project Locally

```bash
git clone https://github.com/weiyehu-beep/judy-healthcare-chatbot-ui--public-type.git
cd judy-healthcare-chatbot-ui--public-type
npm install
cp .env.local.example .env.local
npm run dev
then open http://localhost:3000

---

## ✨ Highlights

- Demonstrates real-world integration of AI services into a web application
- Shows experience working with cloud services and API orchestration
- Clean separation between UI, API, and inference layers
- Codebase structure suitable for team-based development

---

## 🔮 Possible Improvements

- Add authentication and role-based access control
- Improve UI/UX for healthcare workflows
- Introduce CI/CD pipelines
- Expand automated test coverage
- Enhance observability and monitoring

---

## 📄 Open Source Notice

This project is derived from an open-source repository and is used in compliance with its license.  
All modifications and additions in this repository are intended for educational and demonstration purposes.
