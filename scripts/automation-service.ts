import 'dotenv/config';
import dbConnect from '../lib/dbConnect';
import UserAutomation from '../lib/models/user-automation';
import { decryptPrivateKey } from '../lib/encryption';
import { ethers } from 'ethers';

// AgentSwap Contract ABI
const AGENT_SWAP_ABI = [
  "function swapTokenForToken(address tokenIn, address tokenOut, uint256 amountIn, uint256 amountOutMin, address to) public",
  "function swapTokenForBnb(address tokenIn, uint256 amountIn, uint256 amountOutMin, address to) public",
  "function swapBnbForToken(address tokenOut, uint256 amountOutMin, address to) public payable"
];

// Contract address for AgentSwap
const AGENT_SWAP_ADDRESS = "0x8f34751023D140C75A62B0809dB3E04c8F59428c";

// Token addresses
const TOKEN_ADDRESSES = {
  "TWT": "0x4B0F1812e5Df2A09796481Ff14017e6005508003",
  "XVS": "0xcF6BB5389c92Bdda8a3747Ddb454cB7a64626C63",
  "CAKE": "0x0E09FaBB73Bd3Ade0a17ECC321fD13a19e81cE82"
};

interface TokenAllocation {
  symbol: string;
  value: number;
  percentage: number;
  usdValue: number;
}

interface PortfolioData {
  address: string;
  balances: Record<string, string>;
  allocation: TokenAllocation[];
  totalValue: number;
}

interface FlaskSellerDelivery {
  new_allocation: Record<string, number>;
  predictions: Array<{
    token: string;
    return_7d: number;
  }>;
}

class AutomationService {
  private isRunning = false;
  private intervalId: NodeJS.Timeout | null = null;

  constructor() {
    console.log('🤖 Automation Service initialized');
  }

  async start() {
    if (this.isRunning) {
      console.log('Automation service is already running');
      return;
    }

    this.isRunning = true;
    console.log('🚀 Starting automation service...');

    // Run immediately on start
    await this.checkAndExecuteAutomations();

    // Then check every 5 minutes
    this.intervalId = setInterval(async () => {
      await this.checkAndExecuteAutomations();
    }, 5 * 60 * 1000); // 5 minutes

    console.log('✅ Automation service started - checking every 5 minutes');
  }

  async stop() {
    if (!this.isRunning) {
      console.log('Automation service is not running');
      return;
    }

    this.isRunning = false;
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }

    console.log('🛑 Automation service stopped');
  }

  private async checkAndExecuteAutomations() {
    try {
      await dbConnect();
      
      const now = new Date();
      const automations = await UserAutomation.find({
        enabled: true,
        nextExecution: { $lte: now }
      });

      console.log(`🔍 Found ${automations.length} automations ready for execution`);

      for (const automation of automations) {
        try {
          await this.executeAutomation(automation);
        } catch (error) {
          console.error(`❌ Error executing automation for ${automation.walletAddress}:`, error);
        }
      }
    } catch (error) {
      console.error('❌ Error in automation check:', error);
    }
  }

  private async executeAutomation(automation: any) {
    console.log(`🎯 Executing automation for wallet: ${automation.walletAddress}`);
    
    try {
      // Step 1: Get current portfolio data
      const portfolioData = await this.fetchPortfolioData(automation.walletAddress);
      if (!portfolioData) {
        console.log(`⚠️ No portfolio data found for ${automation.walletAddress}`);
        return;
      }

      // Step 2: Call ACP buyer to get AI recommendations
      const aiRecommendation = await this.getAIRecommendation(portfolioData, automation.riskProfile);
      if (!aiRecommendation) {
        console.log(`⚠️ No AI recommendation received for ${automation.walletAddress}`);
        return;
      }

      // Step 3: Calculate required swaps
      const swaps = this.calculateRequiredSwaps(portfolioData, aiRecommendation.new_allocation);
      if (swaps.length === 0) {
        console.log(`✅ Portfolio is already balanced for ${automation.walletAddress}`);
        await this.updateLastExecution(automation);
        return;
      }

      // Step 4: Execute swaps
      const success = await this.executeSwaps(automation.walletAddress, swaps, automation);
      
      if (success) {
        console.log(`✅ Automation completed successfully for ${automation.walletAddress}`);
        await this.updateLastExecution(automation);
        
        // Store swap log
        await this.storeSwapLog(automation.walletAddress, portfolioData, aiRecommendation);
      } else {
        console.log(`❌ Automation failed for ${automation.walletAddress}`);
      }

    } catch (error) {
      console.error(`❌ Error in automation execution for ${automation.walletAddress}:`, error);
    }
  }

  private async fetchPortfolioData(walletAddress: string): Promise<PortfolioData | null> {
    try {
      const response = await fetch(`${process.env.NEXTAUTH_URL || 'http://localhost:3000'}/api/portfolio`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ walletAddress }),
      });

      if (!response.ok) {
        throw new Error(`Portfolio API returned ${response.status}`);
      }

      return await response.json();
    } catch (error) {
      console.error('Error fetching portfolio data:', error);
      return null;
    }
  }

  private async getAIRecommendation(portfolio: PortfolioData, strategy: string): Promise<FlaskSellerDelivery | null> {
    try {
      // Convert portfolio allocation to the format expected by ACP
      const currentAllocation = portfolio.allocation.reduce((acc, token) => {
        acc[token.symbol] = token.percentage / 100; // Convert percentage to decimal
        return acc;
      }, {} as Record<string, number>);

      const response = await fetch(`${process.env.NEXTAUTH_URL || 'http://localhost:3000'}/api/test-acp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          walletAddress: portfolio.address,
          realPortfolio: {
            current_portfolio: currentAllocation,
            strategy
          }
        }),
      });

      if (!response.ok) {
        throw new Error(`ACP API returned ${response.status}`);
      }

      const result = await response.json();
      return result.output?.delivery || null;
    } catch (error) {
      console.error('Error getting AI recommendation:', error);
      return null;
    }
  }

  private calculateRequiredSwaps(portfolio: PortfolioData, targetAllocation: Record<string, number>): Array<{
    fromToken: string;
    toToken: string;
    fromTokenAmount: number;
    usdValueToSwap: number;
  }> {
    const swaps: Array<{
      fromToken: string;
      toToken: string;
      fromTokenAmount: number;
      usdValueToSwap: number;
    }> = [];

    const currentTokens = portfolio.allocation.reduce((acc, token) => {
      acc[token.symbol] = {
        value: token.value,
        usdValue: token.usdValue,
        percentage: token.percentage
      };
      return acc;
    }, {} as Record<string, { value: number, usdValue: number, percentage: number }>);

    const totalUsdValue = portfolio.totalValue;
    
    // Calculate target USD values
    const targetUsdValues = Object.entries(targetAllocation).reduce((acc, [symbol, allocation]) => {
      acc[symbol] = allocation * totalUsdValue;
      return acc;
    }, {} as Record<string, number>);

    // Find over-allocated and under-allocated tokens
    const overAllocatedTokens = Object.keys(currentTokens)
      .filter(symbol => {
        const targetUsd = targetUsdValues[symbol] || 0;
        return currentTokens[symbol].usdValue > targetUsd;
      })
      .sort((a, b) => 
        (currentTokens[b].usdValue - (targetUsdValues[b] || 0)) - 
        (currentTokens[a].usdValue - (targetUsdValues[a] || 0))
      );

    const underAllocatedTokens = Object.keys(currentTokens)
      .filter(symbol => {
        const targetUsd = targetUsdValues[symbol] || 0;
        return currentTokens[symbol].usdValue < targetUsd;
      })
      .sort((a, b) => 
        ((targetUsdValues[b] || 0) - currentTokens[b].usdValue) - 
        ((targetUsdValues[a] || 0) - currentTokens[a].usdValue)
      );

    // Create swaps (limit to 2 for simplicity)
    if (overAllocatedTokens.length > 0 && underAllocatedTokens.length > 0) {
      for (let i = 0; i < Math.min(2, underAllocatedTokens.length); i++) {
        const toToken = underAllocatedTokens[i];
        const fromToken = overAllocatedTokens[0];
        
        const fromCurrentUsd = currentTokens[fromToken].usdValue;
        const fromTargetUsd = targetUsdValues[fromToken] || 0;
        
        const toCurrentUsd = currentTokens[toToken].usdValue;
        const toTargetUsd = targetUsdValues[toToken] || 0;
        
        const usdValueToSwap = Math.min(
          fromCurrentUsd - fromTargetUsd,
          toTargetUsd - toCurrentUsd
        );
        
        if (usdValueToSwap > 0) {
          const fromTokenPrice = fromCurrentUsd / currentTokens[fromToken].value;
          const fromTokenAmount = usdValueToSwap / fromTokenPrice;
          
          swaps.push({
            fromToken,
            toToken,
            fromTokenAmount,
            usdValueToSwap
          });
        }
      }
    }

    return swaps;
  }

  private async executeSwaps(walletAddress: string, swaps: Array<{
    fromToken: string;
    toToken: string;
    fromTokenAmount: number;
    usdValueToSwap: number;
  }>, automation: any): Promise<boolean> {
    try {
      // Check if user has encrypted private key
      if (!automation.encryptedPrivateKey || !automation.salt) {
        console.error(`❌ No encrypted private key found for ${walletAddress}`);
        return false;
      }

      // For security, we need the user's password to decrypt the private key
      // In a real implementation, this could be:
      // 1. Stored securely in environment variables per user
      // 2. Retrieved from a secure key management service
      // 3. Entered by user during automation setup and stored temporarily
      
      // For now, we'll simulate the decryption and execution
      console.log(`🔐 Decrypting private key for ${walletAddress}`);
      
      // TODO: Get user's password from secure storage
      // const userPassword = await this.getUserPassword(walletAddress);
      // const privateKey = decryptPrivateKey(automation.encryptedPrivateKey, automation.salt, userPassword);
      
      console.log(`🔄 Executing ${swaps.length} swaps for ${walletAddress}`);
      
      // Set up provider and wallet
      // const provider = new ethers.JsonRpcProvider('https://bsc-dataseed.binance.org/');
      // const wallet = new ethers.Wallet(privateKey, provider);
      
      for (const swap of swaps) {
        console.log(`  - ${swap.fromTokenAmount.toFixed(6)} ${swap.fromToken} → ${swap.toToken} ($${swap.usdValueToSwap.toFixed(2)})`);
        
        // Check minimum swap amount
        if (swap.usdValueToSwap < automation.minSwapAmount) {
          console.log(`  ⚠️ Swap amount $${swap.usdValueToSwap.toFixed(2)} below minimum $${automation.minSwapAmount}, skipping`);
          continue;
        }

        // TODO: Implement actual swap execution
        // 1. Create contract instances
        // 2. Check and approve token spending
        // 3. Execute swap with gas limit and slippage protection
        // 4. Wait for confirmation
        
        // Example implementation:
        /*
        const contract = new ethers.Contract(AGENT_SWAP_ADDRESS, AGENT_SWAP_ABI, wallet);
        const tokenContract = new ethers.Contract(fromToken, ERC20_ABI, wallet);
        
        // Approve token spending
        const amount = ethers.parseUnits(swap.fromTokenAmount.toFixed(18), 18);
        const approveTx = await tokenContract.approve(AGENT_SWAP_ADDRESS, amount);
        await approveTx.wait();
        
        // Execute swap
        const swapTx = await contract.swapTokenForToken(
          TOKEN_ADDRESSES[swap.fromToken],
          TOKEN_ADDRESSES[swap.toToken],
          amount,
          0, // amountOutMin (with slippage protection)
          walletAddress,
          { gasLimit: automation.gasLimit }
        );
        
        const receipt = await swapTx.wait();
        console.log(`  ✅ Swap executed: ${receipt.transactionHash}`);
        */
        
        // For now, simulate the swap
        await new Promise(resolve => setTimeout(resolve, 2000));
        console.log(`  ✅ Swap simulated successfully`);
      }
      
      return true;
    } catch (error) {
      console.error('Error executing swaps:', error);
      return false;
    }
  }

  private async updateLastExecution(automation: any) {
    try {
      const now = new Date();
      const intervalMs = automation.interval === '1d' ? 24 * 60 * 60 * 1000 :
                        automation.interval === '3d' ? 3 * 24 * 60 * 60 * 1000 :
                        7 * 24 * 60 * 60 * 1000; // 1 week
      
      const nextExecution = new Date(now.getTime() + intervalMs);

      await UserAutomation.findByIdAndUpdate(automation._id, {
        lastExecution: now,
        nextExecution
      });

      console.log(`📅 Updated execution times for ${automation.walletAddress}:`);
      console.log(`  - Last: ${now.toISOString()}`);
      console.log(`  - Next: ${nextExecution.toISOString()}`);
    } catch (error) {
      console.error('Error updating execution times:', error);
    }
  }

  private async storeSwapLog(walletAddress: string, portfolio: PortfolioData, aiRecommendation: FlaskSellerDelivery) {
    try {
      const oldAllocation = portfolio.allocation.reduce((acc, token) => {
        acc[token.symbol] = token.percentage;
        return acc;
      }, {} as Record<string, number>);

      const newAllocation = Object.entries(aiRecommendation.new_allocation).reduce((acc, [symbol, allocation]) => {
        acc[symbol] = allocation * 100; // Convert decimal to percentage
        return acc;
      }, {} as Record<string, number>);

      const swapData = {
        walletAddress,
        oldAllocation,
        newAllocation,
        strategy: 'Automated',
        timestamp: new Date().toISOString(),
        swapId: `auto-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`
      };

      const response = await fetch(`${process.env.NEXTAUTH_URL || 'http://localhost:3000'}/api/storelogsr2`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ swapData }),
      });

      if (response.ok) {
        console.log(`📝 Swap log stored for ${walletAddress}`);
      } else {
        console.error(`❌ Failed to store swap log for ${walletAddress}`);
      }
    } catch (error) {
      console.error('Error storing swap log:', error);
    }
  }
}

// Export singleton instance
export const automationService = new AutomationService();

// Start the service if this file is run directly
if (require.main === module) {
  automationService.start().catch(console.error);
  
  // Graceful shutdown
  process.on('SIGINT', async () => {
    console.log('\n🛑 Received SIGINT, shutting down gracefully...');
    await automationService.stop();
    process.exit(0);
  });
  
  process.on('SIGTERM', async () => {
    console.log('\n🛑 Received SIGTERM, shutting down gracefully...');
    await automationService.stop();
    process.exit(0);
  });
}
