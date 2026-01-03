/**
 * Socket.IO event handlers for anonymous multi-chat
 * 
 * In-memory storage maps:
 * - codeToSocketId: Maps user code to their socket ID
 * - socketIdToCode: Maps socket ID to user code
 * - activeChats: Maps user code to Set of partner codes (supports multiple chats)
 * - registeredCodes: Set of all codes ever registered (prevents code theft)
 */

import { generateUniqueCode } from './utils/generateCode.js';

// ============================================
// IN-MEMORY STORAGE (cleared on server restart)
// ============================================

/** @type {Map<string, string>} code → socketId */
const codeToSocketId = new Map();

/** @type {Map<string, string>} socketId → code */
const socketIdToCode = new Map();

/** @type {Map<string, Set<string>>} code → Set of partner codes (multi-chat) */
const activeChats = new Map();

/** @type {Set<string>} All registered codes (persistent across reconnects within server lifetime) */
const registeredCodes = new Set();

// ============================================
// HELPER FUNCTIONS
// ============================================

/**
 * Get all existing codes as a Set for collision checking
 * @returns {Set<string>}
 */
function getExistingCodes() {
  return registeredCodes;
}

/**
 * Check if a code is currently online (has active socket)
 * @param {string} code
 * @returns {boolean}
 */
function isCodeOnline(code) {
  return codeToSocketId.has(code);
}

/**
 * Get or create chat set for a user
 * @param {string} code
 * @returns {Set<string>}
 */
function getOrCreateChatSet(code) {
  if (!activeChats.has(code)) {
    activeChats.set(code, new Set());
  }
  return activeChats.get(code);
}

/**
 * Clean up socket mappings for a given code (but keep registered code)
 * @param {string} code - User code to clean up socket for
 */
function cleanupSocket(code) {
  const socketId = codeToSocketId.get(code);
  
  // Remove from code ↔ socketId maps (but keep in registeredCodes)
  codeToSocketId.delete(code);
  if (socketId) {
    socketIdToCode.delete(socketId);
  }
  
  // Note: We do NOT delete activeChats - user might reconnect
}

/**
 * Remove a specific chat connection between two users
 * @param {string} code1 
 * @param {string} code2 
 */
function removeChatConnection(code1, code2) {
  const chats1 = activeChats.get(code1);
  const chats2 = activeChats.get(code2);
  
  if (chats1) chats1.delete(code2);
  if (chats2) chats2.delete(code1);
}

/**
 * Get partner's socket by user code
 * @param {string} partnerCode - Partner's code
 * @returns {string|undefined} - Partner's socket ID
 */
function getPartnerSocketId(partnerCode) {
  return codeToSocketId.get(partnerCode);
}

// ============================================
// SOCKET EVENT HANDLERS
// ============================================

/**
 * Initialize socket handlers
 * @param {import('socket.io').Server} io - Socket.IO server instance
 */
export function initializeSocketHandlers(io) {
  io.on('connection', (socket) => {
    console.log(`[CONNECT] Socket connected: ${socket.id}`);

    // -----------------------------------------
    // EVENT: generate_code
    // Client requests a new random code (first time user)
    // -----------------------------------------
    socket.on('generate_code', () => {
      try {
        // Check if this socket already has a code
        const existingCode = socketIdToCode.get(socket.id);
        if (existingCode) {
          socket.emit('code_generated', { code: existingCode });
          console.log(`[CODE] Returned existing code for ${socket.id}: ${existingCode}`);
          return;
        }

        // Generate unique code
        const code = generateUniqueCode(getExistingCodes());
        
        // Store mappings
        codeToSocketId.set(code, socket.id);
        socketIdToCode.set(socket.id, code);
        registeredCodes.add(code);
        
        // Emit code to client
        socket.emit('code_generated', { code });
        console.log(`[CODE] Generated new code for ${socket.id}: ${code}`);
        
      } catch (error) {
        console.error(`[ERROR] Code generation failed: ${error.message}`);
        socket.emit('error', { message: 'Failed to generate code. Please try again.' });
      }
    });

    // -----------------------------------------
    // EVENT: register_code
    // Client wants to re-register with their saved code
    // -----------------------------------------
    socket.on('register_code', ({ code }) => {
      try {
        if (!code || typeof code !== 'string') {
          socket.emit('registration_failed', { message: 'Invalid code format.' });
          return;
        }

        const normalizedCode = code.trim().toUpperCase();

        // Check if this socket already has a code
        const existingCode = socketIdToCode.get(socket.id);
        if (existingCode) {
          socket.emit('code_registered', { code: existingCode });
          console.log(`[REGISTER] Socket already has code: ${existingCode}`);
          return;
        }

        // Check if code is already online with another socket
        if (isCodeOnline(normalizedCode)) {
          socket.emit('registration_failed', { 
            message: 'Code is already in use on another device.' 
          });
          console.log(`[REGISTER] Code ${normalizedCode} already online`);
          return;
        }

        // If code was registered before, allow re-registration
        // If code is new, register it
        codeToSocketId.set(normalizedCode, socket.id);
        socketIdToCode.set(socket.id, normalizedCode);
        registeredCodes.add(normalizedCode);

        socket.emit('code_registered', { code: normalizedCode });
        console.log(`[REGISTER] Code registered for ${socket.id}: ${normalizedCode}`);

        // Check if user has pending messages from any partners
        const userChats = activeChats.get(normalizedCode);
        if (userChats && userChats.size > 0) {
          // Notify partners that this user is back online
          for (const partnerCode of userChats) {
            const partnerSocketId = getPartnerSocketId(partnerCode);
            if (partnerSocketId) {
              io.to(partnerSocketId).emit('partner_online', { code: normalizedCode });
            }
          }
        }
        
      } catch (error) {
        console.error(`[ERROR] Code registration failed: ${error.message}`);
        socket.emit('registration_failed', { message: 'Registration failed. Please try again.' });
      }
    });

    // -----------------------------------------
    // EVENT: connect_code
    // Client wants to connect/add a partner via their code
    // -----------------------------------------
    socket.on('connect_code', ({ partnerCode }) => {
      try {
        const myCode = socketIdToCode.get(socket.id);
        
        // Validate: User must have a code first
        if (!myCode) {
          socket.emit('error', { message: 'You must generate a code first.' });
          return;
        }

        // Validate: Partner code provided
        if (!partnerCode || typeof partnerCode !== 'string') {
          socket.emit('error', { message: 'Invalid partner code.' });
          return;
        }

        // Normalize partner code
        const normalizedPartnerCode = partnerCode.trim().toUpperCase();

        // Validate: Cannot connect to self
        if (normalizedPartnerCode === myCode) {
          socket.emit('error', { message: 'Cannot connect to yourself.' });
          return;
        }

        // Validate: Partner code must be registered (exist or have existed)
        if (!registeredCodes.has(normalizedPartnerCode)) {
          socket.emit('error', { message: 'User not found. Check the code and try again.' });
          return;
        }

        // Get or create chat sets for both users
        const myChats = getOrCreateChatSet(myCode);
        const partnerChats = getOrCreateChatSet(normalizedPartnerCode);

        // Check if already connected
        if (myChats.has(normalizedPartnerCode)) {
          socket.emit('already_connected', { with: normalizedPartnerCode });
          console.log(`[CHAT] Already connected: ${myCode} ↔ ${normalizedPartnerCode}`);
          return;
        }

        // Create bidirectional chat mapping
        myChats.add(normalizedPartnerCode);
        partnerChats.add(myCode);

        // Check if partner is online
        const partnerSocketId = getPartnerSocketId(normalizedPartnerCode);
        const isPartnerOnline = !!partnerSocketId;

        // Notify the connecting user
        socket.emit('connected', { 
          with: normalizedPartnerCode, 
          isOnline: isPartnerOnline 
        });

        // Notify partner if online
        if (partnerSocketId) {
          io.to(partnerSocketId).emit('connection_request', { 
            from: myCode 
          });
        }

        console.log(`[CHAT] Connected: ${myCode} ↔ ${normalizedPartnerCode} (partner online: ${isPartnerOnline})`);
        
      } catch (error) {
        console.error(`[ERROR] Connection failed: ${error.message}`);
        socket.emit('error', { message: 'Connection failed. Please try again.' });
      }
    });

    // -----------------------------------------
    // EVENT: send_message
    // Client sends an encrypted message to a specific partner
    // Backend ONLY relays the encrypted blob
    // -----------------------------------------
    socket.on('send_message', ({ partnerCode, encryptedMessage, messageId }) => {
      try {
        const myCode = socketIdToCode.get(socket.id);
        
        // Validate: User has a code
        if (!myCode) {
          socket.emit('error', { message: 'You must generate a code first.' });
          return;
        }

        // Validate: Partner code provided
        if (!partnerCode || typeof partnerCode !== 'string') {
          socket.emit('error', { message: 'Invalid partner code.' });
          return;
        }

        const normalizedPartnerCode = partnerCode.trim().toUpperCase();

        // Validate: User has an active chat with this partner
        const myChats = activeChats.get(myCode);
        if (!myChats || !myChats.has(normalizedPartnerCode)) {
          socket.emit('error', { message: 'You are not connected to this user.' });
          return;
        }

        // Validate: Message exists
        if (!encryptedMessage) {
          socket.emit('error', { message: 'Message is empty.' });
          return;
        }

        // Get partner socket
        const partnerSocketId = getPartnerSocketId(normalizedPartnerCode);
        
        if (partnerSocketId) {
          // Partner is online - relay immediately
          io.to(partnerSocketId).emit('receive_message', { 
            from: myCode,
            encryptedMessage,
            messageId,
            timestamp: Date.now()
          });
          
          // Confirm delivery to sender
          socket.emit('message_delivered', { messageId, status: 'delivered' });
        } else {
          // Partner is offline
          socket.emit('message_delivered', { messageId, status: 'pending' });
        }
        
        // Note: We intentionally do NOT log message content or store messages
        console.log(`[MSG] Message relayed: ${myCode} → ${normalizedPartnerCode}`);
        
      } catch (error) {
        console.error(`[ERROR] Message relay failed: ${error.message}`);
        socket.emit('error', { message: 'Failed to send message.' });
      }
    });

    // -----------------------------------------
    // EVENT: typing
    // Notify partner that user is typing
    // -----------------------------------------
    socket.on('typing', ({ partnerCode, isTyping }) => {
      try {
        const myCode = socketIdToCode.get(socket.id);
        if (!myCode) return;

        const normalizedPartnerCode = partnerCode?.trim().toUpperCase();
        const partnerSocketId = getPartnerSocketId(normalizedPartnerCode);
        
        if (partnerSocketId) {
          io.to(partnerSocketId).emit('partner_typing', { 
            from: myCode, 
            isTyping 
          });
        }
      } catch (error) {
        console.error(`[ERROR] Typing indicator failed: ${error.message}`);
      }
    });

    // -----------------------------------------
    // EVENT: disconnect
    // Client disconnects (intentionally or due to network issues)
    // -----------------------------------------
    socket.on('disconnect', () => {
      try {
        const myCode = socketIdToCode.get(socket.id);
        
        if (myCode) {
          // Notify all active chat partners that user went offline
          const myChats = activeChats.get(myCode);
          if (myChats) {
            for (const partnerCode of myChats) {
              const partnerSocketId = getPartnerSocketId(partnerCode);
              if (partnerSocketId) {
                io.to(partnerSocketId).emit('partner_offline', { code: myCode });
              }
            }
          }
          
          // Clean up socket mappings (but keep registered code and chat connections)
          cleanupSocket(myCode);
          
          console.log(`[DISCONNECT] User went offline: ${myCode}`);
        } else {
          console.log(`[DISCONNECT] Socket disconnected: ${socket.id} (no code assigned)`);
        }
        
      } catch (error) {
        console.error(`[ERROR] Disconnect cleanup failed: ${error.message}`);
      }
    });

    // -----------------------------------------
    // EVENT: disconnect_chat
    // Client explicitly wants to remove a specific chat connection
    // -----------------------------------------
    socket.on('disconnect_chat', ({ partnerCode }) => {
      try {
        const myCode = socketIdToCode.get(socket.id);
        
        if (!myCode) {
          return;
        }

        if (!partnerCode) {
          socket.emit('error', { message: 'Partner code required.' });
          return;
        }

        const normalizedPartnerCode = partnerCode.trim().toUpperCase();

        // Remove chat connection
        removeChatConnection(myCode, normalizedPartnerCode);

        // Notify partner if online
        const partnerSocketId = getPartnerSocketId(normalizedPartnerCode);
        if (partnerSocketId) {
          io.to(partnerSocketId).emit('chat_removed', { by: myCode });
        }
        
        socket.emit('chat_disconnected', { with: normalizedPartnerCode });
        console.log(`[CHAT END] Chat removed: ${myCode} ↔ ${normalizedPartnerCode}`);
        
      } catch (error) {
        console.error(`[ERROR] Chat disconnect failed: ${error.message}`);
      }
    });

    // -----------------------------------------
    // EVENT: get_partner_status
    // Check if a specific partner is online
    // -----------------------------------------
    socket.on('get_partner_status', ({ partnerCode }) => {
      try {
        const normalizedPartnerCode = partnerCode?.trim().toUpperCase();
        const isOnline = isCodeOnline(normalizedPartnerCode);
        
        socket.emit('partner_status', { 
          code: normalizedPartnerCode, 
          isOnline 
        });
      } catch (error) {
        console.error(`[ERROR] Status check failed: ${error.message}`);
      }
    });
  });
}

// Export for testing/debugging (optional)
export const _internal = {
  codeToSocketId,
  socketIdToCode,
  activeChats,
  registeredCodes,
  getExistingCodes,
  cleanupSocket,
};
