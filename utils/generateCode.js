/**
 * Generates a random, uppercase, human-shareable code.
 * Uses only uppercase letters and digits (excluding ambiguous characters).
 * 
 * @param {number} length - Length of the code (default: 6)
 * @returns {string} - Generated code
 */

// Characters excluded: 0, O, I, 1, L to avoid confusion
const CHARSET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/**
 * Generate a random code of specified length
 * @param {number} length - Code length (6-8 recommended)
 * @returns {string} - Uppercase alphanumeric code
 */
export function generateCode(length = 6) {
  let code = '';
  
  for (let i = 0; i < length; i++) {
    const randomIndex = Math.floor(Math.random() * CHARSET.length);
    code += CHARSET[randomIndex];
  }
  
  return code;
}

/**
 * Generate a unique code that doesn't exist in the provided set
 * @param {Set<string>} existingCodes - Set of existing codes to avoid collision
 * @param {number} length - Code length
 * @param {number} maxAttempts - Maximum generation attempts before throwing
 * @returns {string} - Unique code
 */
export function generateUniqueCode(existingCodes, length = 6, maxAttempts = 100) {
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const code = generateCode(length);
    
    if (!existingCodes.has(code)) {
      return code;
    }
  }
  
  // If we exhaust attempts, try with longer code
  throw new Error('Unable to generate unique code. Consider increasing code length.');
}

export default { generateCode, generateUniqueCode };
