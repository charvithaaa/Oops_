# Oops! — A Personal Notes App with Undo & Redo

**A little space for your thoughts.**

Oops! is a full-stack MERN notes application designed to make writing, organizing, and revisiting notes simple. It goes beyond basic note-taking by maintaining an activity trail of changes and supporting undo and redo operations.

The project explores reliable history management, persistent state, and reversible operations in a practical full-stack application.

## Screenshots

### Sign In
![Oops! Sign In](docs/screenshots/signin.webp)

<img width="1914" height="914" alt="4" src="https://github.com/user-attachments/assets/47f5ea97-8b3c-42ce-ab88-6c871447af60" />

### Create Account
![Oops! Create Account](docs/screenshots/signup.webp)
<img width="1919" height="912" alt="5" src="https://github.com/user-attachments/assets/c343c1dc-5740-4c37-878e-aeca7b3a0f74" />


### Notes Dashboard and Activity Timeline
![Oops! Notes Dashboard](docs/screenshots/dashboard.webp)
<img width="1898" height="916" alt="1" src="https://github.com/user-attachments/assets/b8bf2db1-f7d6-4703-9929-400abdcee13f" />


### Activity History
![Oops! Activity Timeline](docs/screenshots/activity.webp)
<img width="526" height="668" alt="2" src="https://github.com/user-attachments/assets/be9e1c19-0539-4066-b147-716d3f08bbd0" />


### Trash and Restore
![Oops! Trash and Restore](docs/screenshots/trash.webp)
<img width="1334" height="888" alt="3" src="https://github.com/user-attachments/assets/d8efdbcc-f13d-4903-aea8-3094bc013ad2" />

## Features

### Authentication
- User registration and login.
- Password hashing.
- Protected application routes.
- User-specific notes and activity.

### Notes Management
- Create, view, and edit notes.
- Soft-delete notes instead of permanently removing them.
- Restore notes from Trash.
- Cursor-based pagination.
- Optimistic concurrency checks to protect against conflicting updates.

### Undo and Redo
- Undo and redo note operations.
- Maintain an activity trail of changes.
- Track actions such as creation, deletion, restoration, undo, and redo.
- Preserve historical before-and-after snapshots.
- Support reliable state transitions.

### History and Reliability
- Immutable legacy action records.
- Transactional history operations.
- Ownership validation.
- Input validation and error handling.
- Automated unit and integration tests.

### Architecture Exploration
The project also includes a newer generic history-engine implementation, designed around versioned event contracts, command registration, reversible patches, event replay, and persistent workspace history. This is an ongoing architectural extension and is not yet fully integrated into the existing notes interface.

## Technology Stack

| Layer | Technologies |
|---|---|
| Frontend | React.js, Vite, JavaScript, CSS |
| Backend | Node.js, Express.js |
| Database | MongoDB |
| ODM | Mongoose |
| Validation | Zod |
| Authentication | JWT, bcrypt |
| Testing | Vitest |
| Version Control | Git, GitHub |

## Application Architecture

Oops! follows a client-server architecture.

```text
                 React + Vite
                  Frontend
                     |
                  REST API
                     |
              Node.js + Express
                     |
          +----------+----------+
          |          |          |
      Auth API    Notes API  History API
          |          |          |
          +----------+----------+
                     |
              Service Layer
                     |
             History Management
                     |
                  MongoDB
```

### History Engine Design

The project explores an event-based approach to history management.

The generic history engine separates history processing from domain-specific operations. Its design includes:

- Versioned event contracts.
- Command registration and validation.
- Reversible state patches.
- Sequential event and revision tracking.
- Undo/redo state management.
- Event replay and projection rebuilding.

The goal is to make history management reusable across different application domains.

## Project Structure

```text
Oops_/
│
├── client/
│   ├── src/
│   ├── public/
│   └── package.json
│
├── server/
│   ├── src/
│   │   ├── contracts/
│   │   ├── history-core/
│   │   ├── models/
│   │   ├── routes/
│   │   ├── services/
│   │   └── scripts/
│   └── package.json
│
├── docs/
│   └── screenshots/
│
└── README.md
```

## Installation and Setup

### Prerequisites

Install the following:

- Node.js and npm
- MongoDB
- Git

### 1. Clone the repository

```bash
git clone https://github.com/charvithaaa/Oops_.git
cd Oops_
```

### 2. Install dependencies

Install frontend dependencies:

```bash
cd client
npm install
```

Install backend dependencies:

```bash
cd ../server
npm install
```

### 3. Configure environment variables

Create a `.env` file inside the `server` directory.

```env
NODE_ENV=development
PORT=5000
MONGODB_URI=mongodb://127.0.0.1:27017/oops?replicaSet=rs0
JWT_SECRET=your_secure_secret
CLIENT_ORIGIN=http://localhost:5173
```

Replace `your_secure_secret` with a secure secret of your own.

Do not commit `.env` files or expose credentials.

### 4. Start MongoDB

Make sure MongoDB is running and the configured replica set is initialized. MongoDB transactions are used by the history operations.

### 5. Start the backend

From the `server` directory:

```bash
npm run dev
```

### 6. Start the frontend

Open another terminal:

```bash
cd client
npm run dev
```

Open the local URL displayed by Vite, usually:

```text
http://localhost:5173
```

## Testing

The project includes frontend and backend automated tests.

At a previously verified development checkpoint:

- Frontend: 7 tests passed.
- Backend: 67 tests passed.
- Total: 74 tests passed.
- Production build completed successfully.
- A previous dependency audit reported zero vulnerabilities.

These results represent an earlier checkpoint. The latest generic history-engine integration changes have not yet been fully verified.

## AI-Assisted Development Experience — Code0

Code0 was used as an AI-assisted development environment during the development of Oops!.

It helped support the development workflow through implementation guidance, code generation, architecture refinement, debugging, and iterative improvements.

I used AI assistance as a development aid rather than treating generated code as automatically correct. I reviewed changes, ran tests, investigated errors, and refined the implementation based on the results.

This experience helped me understand how AI-assisted development can accelerate software engineering while reinforcing the importance of code review, debugging, testing, and technical decision-making.

### Specific Tasks Where I Used Code0

**1. MERN Application Development**

Used Code0 to assist with the full-stack application structure and implementation using React, Node.js, Express, and MongoDB.

**2. Authentication and Notes Management**

Used Code0 to assist with registration, login, notes CRUD operations, soft deletion, restoration, and user-specific data access.

**3. Undo/Redo and History Management**

Used Code0 to explore and implement history tracking, reversible operations, action sequencing, and undo/redo behavior.

**4. Backend Validation and Reliability**

Used Code0 to assist with API validation, database transaction handling, error management, and automated testing.

**5. UI Refinement and Debugging**

Used Code0 to improve loading indicators, empty and error states, keyboard accessibility, responsive layouts, and application usability.

## Challenges and Learnings

During this project, I explored several practical software engineering challenges:

- Maintaining consistency between application state and historical actions.
- Implementing reversible operations.
- Handling undo and redo transitions.
- Preventing conflicting updates.
- Maintaining user-specific data isolation.
- Working with MongoDB transactions.
- Writing automated tests for application behavior and failure scenarios.
- Reviewing and validating AI-generated code.

## Future Improvements

- Complete integration of the generic history engine with the notes application.
- Extend the workspace interface with additional resource types.
- Improve history visualization and comparison.
- Expand end-to-end testing.
- Deploy the application for public access.

## Repository

**GitHub:** https://github.com/charvithaaa/Oops_

**Project:** Oops! — A Personal Notes App with Undo & Redo

**Developer:** Charvitha Phani
