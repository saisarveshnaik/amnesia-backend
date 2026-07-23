# amnesia-backend

Backend service for `amnesia-frontend` using Node.js, Express, and MongoDB.

## Setup

1. Install dependencies:

```bash
npm install
```

2. Configure environment variables:

```bash
cp .env.example .env
```

3. Update `.env` with your MongoDB connection string and JWT secret.

4. Start server:

```bash
npm run dev
```

Server runs on `http://localhost:5001` by default.

## API Endpoints

### Register

- Method: `POST`
- URL: `http://localhost:5001/api/auth/register`
- Body (JSON):

```json
{
  "name": "John Doe",
  "email": "john@amneziavpnservice.org",
  "password": "secret123"
}
```

### Login

- Method: `POST`
- URL: `http://localhost:5001/api/auth/login`
- Body (JSON):

```json
{
  "email": "john@amneziavpnservice.org",
  "password": "secret123"
}
```
