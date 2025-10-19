const crypto = require('crypto');

/**
 * Generate a random salt
 */
function generateSalt() {
  return crypto.randomBytes(32).toString('hex');
}

/**
 * Encrypt private key with password
 */
function encryptPrivateKey(privateKey, password) {
  // Generate random salt
  const salt = generateSalt();
  
  // Derive key from password and salt using PBKDF2
  const key = crypto.pbkdf2Sync(password, salt, 100000, 32, 'sha512');
  
  // Generate random IV
  const iv = crypto.randomBytes(16);
  
  // Create cipher
  const cipher = crypto.createCipheriv('aes-256-cbc', key, iv);
  
  // Encrypt the private key
  let encrypted = cipher.update(privateKey, 'utf8', 'hex');
  encrypted += cipher.final('hex');
  
  // Combine IV + encrypted data
  const combined = iv.toString('hex') + ':' + encrypted;
  
  return {
    encrypted: combined,
    salt: salt
  };
}

/**
 * Decrypt private key with password
 */
function decryptPrivateKey(encryptedData, salt, password) {
  try {
    // Derive key from password and salt
    const key = crypto.pbkdf2Sync(password, salt, 100000, 32, 'sha512');
    
    // Split IV and encrypted data
    const parts = encryptedData.split(':');
    const iv = Buffer.from(parts[0], 'hex');
    const encrypted = parts[1];
    
    // Create decipher
    const decipher = crypto.createDecipheriv('aes-256-cbc', key, iv);
    
    // Decrypt
    let decrypted = decipher.update(encrypted, 'hex', 'utf8');
    decrypted += decipher.final('utf8');
    
    return decrypted;
  } catch (error) {
    throw new Error('Failed to decrypt private key. Invalid password or corrupted data.');
  }
}

/**
 * Verify password without decrypting
 */
function verifyPassword(encryptedData, salt, password) {
  try {
    decryptPrivateKey(encryptedData, salt, password);
    return true;
  } catch {
    return false;
  }
}

module.exports = {
  generateSalt,
  encryptPrivateKey,
  decryptPrivateKey,
  verifyPassword
};