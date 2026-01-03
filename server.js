/**
 * TalkX Backend Server
 * 
 * A minimal, production-ready Node.js backend for anonymous multi-chat.
 * 
 * Features:
 * - Anonymous users identified only by random codes
 * - Multi-chat support (chat with multiple contacts)
 * - Persistent code registration (survives reconnects)
 * - No authentication, no database
 * - In-memory storage (cleared on restart)
 * - End-to-end encrypted message relay (backend never sees plaintext)
 * 
 * Privacy guarantees:
 * - No message storage
 * - No IP logging
 * - No device fingerprinting
 * - No identity tracking
 */

import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import { initializeSocketHandlers } from './socket.js';

// ============================================
// CONFIGURATION
// ============================================

const PORT = process.env.PORT || 3000;
const CORS_ORIGIN = process.env.CORS_ORIGIN || '*';

// ============================================
// SERVER SETUP
// ============================================

const app = express();
const httpServer = createServer(app);

// Initialize Socket.IO with CORS configuration
const io = new Server(httpServer, {
  cors: {
    origin: CORS_ORIGIN,
    methods: ['GET', 'POST'],
  },
  // Optimize for real-time chat
  pingTimeout: 60000,
  pingInterval: 25000,
});

// ============================================
// EXPRESS MIDDLEWARE
// ============================================

// Parse JSON bodies (for potential REST endpoints)
app.use(express.json());

// ============================================
// HTTP ROUTES (minimal, mostly for health checks)
// ============================================

/**
 * Health check endpoint
 * Used by load balancers and monitoring systems
 */
app.get('/health', (req, res) => {
  res.status(200).json({
    status: 'healthy',
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
  });
});

/**
 * Root endpoint
 * Basic server info
 */
app.get('/', (req, res) => {
  res.status(200).json({
    name: 'TalkX Chat Backend',
    version: '1.0.0',
    description: 'Anonymous 1-to-1 chat server',
    socketPath: '/socket.io',
  });
});

/**
 * 404 handler
 */
app.use((req, res) => {
  res.status(404).json({
    error: 'Not Found',
    message: 'This is a WebSocket server. Connect via Socket.IO.',
  });
});

// ============================================
// SOCKET.IO INITIALIZATION
// ============================================

initializeSocketHandlers(io);

// ============================================
// SERVER START
// ============================================

httpServer.listen(PORT, () => {
  console.log('================================================');
  console.log(`  TalkX Backend Server`);
  console.log('================================================');
  console.log(`  Status:    Running`);
  console.log(`  Port:      ${PORT}`);
  console.log(`  WebSocket: ws://localhost:${PORT}`);
  console.log(`  Health:    http://localhost:${PORT}/health`);
  console.log('================================================');
  console.log('  Privacy Mode: ENABLED');
  console.log('  - No message storage');
  console.log('  - No IP logging');
  console.log('  - No persistent data');
  console.log('================================================');
});

// ============================================
// GRACEFUL SHUTDOWN
// ============================================

const shutdown = (signal) => {
  console.log(`\n${signal} received. Shutting down gracefully...`);
  
  // Close all socket connections
  io.close(() => {
    console.log('All socket connections closed.');
    
    httpServer.close(() => {
      console.log('HTTP server closed.');
      process.exit(0);
    });
  });
  
  // Force exit after timeout
  setTimeout(() => {
    console.error('Forced shutdown after timeout.');
    process.exit(1);
  }, 10000);
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

// Handle uncaught exceptions (log without sensitive data)
process.on('uncaughtException', (error) => {
  console.error('Uncaught Exception:', error.message);
  process.exit(1);
});

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled Rejection:', reason);
  process.exit(1);
});

export { app, io, httpServer };
