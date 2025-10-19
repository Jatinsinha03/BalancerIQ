import 'dotenv/config';
import dbConnect from '../lib/dbConnect';
import Automation from '../lib/models/automation';

interface AutomationRequest {
  walletAddress: string;
  swaps: Array<{
    fromToken: string;
    toToken: string;
    fromTokenAmount: number;
    usdValueToSwap: number;
  }>;
  aiRecommendation: {
    new_allocation: Record<string, number>;
    predictions: Array<{
      token: string;
      return_7d: number;
    }>;
  };
  expiresAt: Date;
}

class AutomationWithApproval {
  private pendingRequests = new Map<string, AutomationRequest>();

  async createAutomationRequest(
    walletAddress: string, 
    swaps: any[], 
    aiRecommendation: any
  ): Promise<string> {
    const requestId = `auto-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000); // 30 minutes

    const request: AutomationRequest = {
      walletAddress,
      swaps,
      aiRecommendation,
      expiresAt
    };

    this.pendingRequests.set(requestId, request);

    // Store in database for persistence
    await dbConnect();
    await Automation.findOneAndUpdate(
      { walletAddress: walletAddress.toLowerCase() },
      { 
        pendingRequestId: requestId,
        pendingRequest: request,
        lastRequestAt: new Date()
      },
      { upsert: true }
    );

    console.log(`📋 Created automation request ${requestId} for ${walletAddress}`);
    return requestId;
  }

  async getUserPendingRequest(walletAddress: string): Promise<AutomationRequest | null> {
    await dbConnect();
    const automation = await Automation.findOne({ 
      walletAddress: walletAddress.toLowerCase() 
    });

    if (!automation?.pendingRequestId) return null;

    const request = this.pendingRequests.get(automation.pendingRequestId);
    if (!request) return null;

    // Check if request expired
    if (request.expiresAt < new Date()) {
      this.pendingRequests.delete(automation.pendingRequestId);
      await Automation.findOneAndUpdate(
        { walletAddress: walletAddress.toLowerCase() },
        { $unset: { pendingRequestId: 1, pendingRequest: 1 } }
      );
      return null;
    }

    return request;
  }

  async approveRequest(requestId: string): Promise<boolean> {
    const request = this.pendingRequests.get(requestId);
    if (!request) return false;

    try {
      // Execute the swaps (this would integrate with your existing swap logic)
      console.log(`✅ Executing approved automation request ${requestId}`);
      
      // TODO: Integrate with your existing handleFirstSwap/handleSecondSwap logic
      // For now, simulate execution
      await this.simulateSwapExecution(request.swaps);
      
      // Clean up
      this.pendingRequests.delete(requestId);
      await dbConnect();
      await Automation.findOneAndUpdate(
        { walletAddress: request.walletAddress.toLowerCase() },
        { 
          $unset: { pendingRequestId: 1, pendingRequest: 1 },
          lastExecution: new Date()
        }
      );

      return true;
    } catch (error) {
      console.error(`❌ Failed to execute approved request ${requestId}:`, error);
      return false;
    }
  }

  async rejectRequest(requestId: string): Promise<boolean> {
    const request = this.pendingRequests.get(requestId);
    if (!request) return false;

    console.log(`❌ Rejected automation request ${requestId}`);
    
    // Clean up
    this.pendingRequests.delete(requestId);
    await dbConnect();
    await Automation.findOneAndUpdate(
      { walletAddress: request.walletAddress.toLowerCase() },
      { $unset: { pendingRequestId: 1, pendingRequest: 1 } }
    );

    return true;
  }

  private async simulateSwapExecution(swaps: any[]): Promise<void> {
    for (const swap of swaps) {
      console.log(`🔄 Simulating swap: ${swap.fromTokenAmount.toFixed(6)} ${swap.fromToken} → ${swap.toToken}`);
      await new Promise(resolve => setTimeout(resolve, 2000));
      console.log(`✅ Swap simulated successfully`);
    }
  }

  // Get all pending requests (for admin dashboard)
  getAllPendingRequests(): AutomationRequest[] {
    return Array.from(this.pendingRequests.values());
  }
}

export const automationWithApproval = new AutomationWithApproval();
