import mongoose, { Document, Schema } from 'mongoose';

export interface IAutomation extends Document {
  walletAddress: string;
  enabled: boolean;
  interval: '1d' | '3d' | '1w';
  riskProfile: 'Conservative' | 'Balanced' | 'Growth';
  nextExecution: Date | null;
  lastExecution: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const AutomationSchema = new Schema<IAutomation>({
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
  }
}, {
  timestamps: true
});

// Index for efficient querying
AutomationSchema.index({ walletAddress: 1 });
AutomationSchema.index({ enabled: 1, nextExecution: 1 });

export default mongoose.models.Automation || mongoose.model<IAutomation>('Automation', AutomationSchema);
