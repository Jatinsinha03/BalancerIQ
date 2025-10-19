import mongoose, { Document, Schema } from 'mongoose';

export interface IUserAutomation extends Document {
  walletAddress: string;
  enabled: boolean;
  interval: '1d' | '3d' | '1w';
  riskProfile: 'Conservative' | 'Balanced' | 'Growth';
  nextExecution: Date | null;
  lastExecution: Date | null;
  
  // Encrypted wallet data
  encryptedPrivateKey: string; // Encrypted with user's password
  salt: string; // For additional security
  
  // Automation settings
  gasLimit: number; // Gas limit for transactions (default 500000)
  
  createdAt: Date;
  updatedAt: Date;
}

const UserAutomationSchema = new Schema<IUserAutomation>({
  walletAddress: {
    type: String,
    required: true,
    unique: true,
    lowercase: true
  },
  enabled: {
    type: Boolean,
    required: true,
    default: false
  },
  interval: {
    type: String,
    required: true,
    enum: ['1d', '3d', '1w'],
    default: '3d'
  },
  riskProfile: {
    type: String,
    required: true,
    enum: ['Conservative', 'Balanced', 'Growth'],
    default: 'Balanced'
  },
  nextExecution: {
    type: Date,
    default: null
  },
  lastExecution: {
    type: Date,
    default: null
  },
  encryptedPrivateKey: {
    type: String,
    required: true
  },
  salt: {
    type: String,
    required: true
  },
  gasLimit: {
    type: Number,
    default: 500000
  }
}, {
  timestamps: true
});

// Index for efficient querying
UserAutomationSchema.index({ walletAddress: 1 });
UserAutomationSchema.index({ enabled: 1, nextExecution: 1 });

export default mongoose.models.UserAutomation || mongoose.model<IUserAutomation>('UserAutomation', UserAutomationSchema);
