import crypto from 'crypto';

// Encryption configuration
const ALGORITHM = 'aes-256-gcm';
const KEY_LENGTH = 32; // 256 bits
const IV_LENGTH = 16; // 128 bits
const SALT_LENGTH = 64; // 512 bits
const TAG_LENGTH = 16; // 128 bits

/**
 * Derive a key from password and salt using PBKDF2
 */
function deriveKey(password: string, salt: Buffer): Buffer {
  return crypto.pbkdf2Sync(password, salt, 100000, KEY_LENGTH, 'sha512');
}

/**
 * Generate a random salt
 */
export function generateSalt(): string {
  return crypto.randomBytes(SALT_LENGTH).toString('hex');
}

/**
 * Encrypt private key with password
 */
export function encryptPrivateKey(privateKey: string, password: string): { encrypted: string; salt: string } {
  // Generate random salt
  const salt = generateSalt();
  const saltBuffer = Buffer.from(salt, 'hex');
  
  // Derive key from password and salt
  const key = deriveKey(password, saltBuffer);
  
  // Generate random IV
  const iv = crypto.randomBytes(IV_LENGTH);
  
  // Create cipher
  const cipher = crypto.createCipher(ALGORITHM, key);
  cipher.setAAD(saltBuffer);
  
  // Encrypt the private key
  let encrypted = cipher.update(privateKey, 'utf8', 'hex');
  encrypted += cipher.final('hex');
  
  // Get the authentication tag
  const tag = cipher.getAuthTag();
  
  // Combine IV + tag + encrypted data
  const combined = Buffer.concat([iv, tag, Buffer.from(encrypted, 'hex')]);
  
  return {
    encrypted: combined.toString('hex'),
    salt: salt
  };
}

/**
 * Decrypt private key with password
 */
export function decryptPrivateKey(encryptedData: string, salt: string, password: string): string {
  try {
    const saltBuffer = Buffer.from(salt, 'hex');
    const key = deriveKey(password, saltBuffer);
    
    // Parse the combined data
    const combined = Buffer.from(encryptedData, 'hex');
    const iv = combined.slice(0, IV_LENGTH);
    const tag = combined.slice(IV_LENGTH, IV_LENGTH + TAG_LENGTH);
    const encrypted = combined.slice(IV_LENGTH + TAG_LENGTH);
    
    // Create decipher
    const decipher = crypto.createDecipher(ALGORITHM, key);
    decipher.setAAD(saltBuffer);
    decipher.setAuthTag(tag);
    
    // Decrypt
    let decrypted = decipher.update(encrypted, null, 'utf8');
    decrypted += decipher.final('utf8');
    
    return decrypted;
  } catch (error) {
    throw new Error('Failed to decrypt private key. Invalid password or corrupted data.');
  }
}

/**
 * Verify password without decrypting
 */
export function verifyPassword(encryptedData: string, salt: string, password: string): boolean {
  try {
    decryptPrivateKey(encryptedData, salt, password);
    return true;
  } catch {
    return false;
  }
}
