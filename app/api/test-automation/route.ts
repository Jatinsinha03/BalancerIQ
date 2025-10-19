import { NextRequest, NextResponse } from "next/server";
import dbConnect from "@/lib/dbConnect";
import UserAutomation from "@/lib/models/user-automation";
import { decryptPrivateKey } from "@/lib/encryption";

// Test endpoint to manually trigger automation execution
export async function POST(request: NextRequest) {
  try {
    await dbConnect();
    
    const { walletAddress, password } = await request.json();
    
    if (!walletAddress) {
      return NextResponse.json({
        success: false,
        error: 'Wallet address is required'
      }, { status: 400 });
    }

    // Find the automation configuration
    const automation = await UserAutomation.findOne({
      walletAddress: walletAddress.toLowerCase(),
      enabled: true
    });

    if (!automation) {
      return NextResponse.json({
        success: false,
        error: 'No enabled automation found for this wallet'
      }, { status: 404 });
    }

    if (!automation.encryptedPrivateKey || !automation.salt) {
      return NextResponse.json({
        success: false,
        error: 'No encrypted private key found'
      }, { status: 400 });
    }

    // Decrypt the private key (for testing purposes, we'll use a test password)
    let privateKey: string;
    try {
      privateKey = decryptPrivateKey(automation.encryptedPrivateKey, automation.salt, password || 'hello123@#');
    } catch (error) {
      return NextResponse.json({
        success: false,
        error: 'Failed to decrypt private key. Invalid password.'
      }, { status: 400 });
    }

    // Test portfolio fetch
    const portfolioResponse = await fetch(`${process.env.NEXT_PUBLIC_BASE_URL || 'http://localhost:3000'}/api/portfolio`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ walletAddress })
    });

    if (!portfolioResponse.ok) {
      return NextResponse.json({
        success: false,
        error: 'Failed to fetch portfolio data'
      }, { status: 500 });
    }

    const portfolioData = await portfolioResponse.json();
    console.log('📊 Portfolio data:', portfolioData);

    // Test ACP buyer with real portfolio
    const acpResponse = await fetch(`${process.env.NEXT_PUBLIC_BASE_URL || 'http://localhost:3000'}/api/test-acp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        walletAddress,
        realPortfolio: {
          current_portfolio: {
            TWT: portfolioData.allocation.find((a: any) => a.symbol === 'TWT')?.percentage / 100 || 0,
            XVS: portfolioData.allocation.find((a: any) => a.symbol === 'XVS')?.percentage / 100 || 0,
            CAKE: portfolioData.allocation.find((a: any) => a.symbol === 'CAKE')?.percentage / 100 || 0
          },
          strategy: automation.riskProfile
        }
      })
    });

    if (!acpResponse.ok) {
      return NextResponse.json({
        success: false,
        error: 'Failed to get AI recommendations'
      }, { status: 500 });
    }

    const acpData = await acpResponse.json();
    console.log('🤖 AI recommendations:', acpData);

    // Calculate required swaps using the same logic as dashboard
    const currentTokens = portfolioData.allocation.reduce((acc: any, token: any) => {
      acc[token.symbol] = {
        value: token.value,
        usdValue: token.usdValue,
        percentage: token.percentage
      };
      return acc;
    }, {});

    const totalUsdValue = portfolioData.totalValue;
    
    // Calculate target USD values from AI allocation
    const targetUsdValues = Object.entries(acpData.output.delivery.new_allocation).reduce((acc: any, [symbol, allocation]: [string, any]) => {
      acc[symbol] = allocation * totalUsdValue; // allocation is in decimal (0-1)
      return acc;
    }, {});

    console.log('📊 Current tokens:', currentTokens);
    console.log('🎯 Target USD values:', targetUsdValues);

    // Find tokens that are over their target allocation in USD terms (potential sources)
    const overAllocatedTokens = Object.keys(currentTokens)
      .filter(symbol => {
        const targetUsd = targetUsdValues[symbol] || 0;
        return currentTokens[symbol].usdValue > targetUsd;
      })
      .sort((a, b) => 
        (currentTokens[b].usdValue - (targetUsdValues[b] || 0)) - 
        (currentTokens[a].usdValue - (targetUsdValues[a] || 0))
      );

    // Find tokens that are under their target allocation in USD terms (potential destinations)
    const underAllocatedTokens = Object.keys(currentTokens)
      .filter(symbol => {
        const targetUsd = targetUsdValues[symbol] || 0;
        return currentTokens[symbol].usdValue < targetUsd;
      })
      .sort((a, b) => 
        ((targetUsdValues[b] || 0) - currentTokens[b].usdValue) - 
        ((targetUsdValues[a] || 0) - currentTokens[a].usdValue)
      );

    console.log('📈 Over-allocated tokens:', overAllocatedTokens);
    console.log('📉 Under-allocated tokens:', underAllocatedTokens);

    const swaps = [];
    
    // Create necessary swaps (from highest over-allocation to highest under-allocation in USD terms)
    if (overAllocatedTokens.length > 0 && underAllocatedTokens.length > 0) {
      // We'll only handle the top two priority swaps for simplicity
      for (let i = 0; i < Math.min(2, underAllocatedTokens.length); i++) {
        const toToken = underAllocatedTokens[i];
        const fromToken = overAllocatedTokens[0]; // Always use the most over-allocated token as source
        
        const fromCurrentUsd = currentTokens[fromToken].usdValue;
        const fromTargetUsd = targetUsdValues[fromToken] || 0;
        
        const toCurrentUsd = currentTokens[toToken].usdValue;
        const toTargetUsd = targetUsdValues[toToken] || 0;
        
        // Calculate how much USD value to swap
        const usdValueToSwap = Math.min(
          fromCurrentUsd - fromTargetUsd,
          toTargetUsd - toCurrentUsd
        );
        
        console.log(`🔄 Swap calculation for ${fromToken} → ${toToken}:`);
        console.log(`  From current: $${fromCurrentUsd.toFixed(2)}, target: $${fromTargetUsd.toFixed(2)}`);
        console.log(`  To current: $${toCurrentUsd.toFixed(2)}, target: $${toTargetUsd.toFixed(2)}`);
        console.log(`  USD value to swap: $${usdValueToSwap.toFixed(2)}`);
        
        // Ensure we don't try to swap more than available
        if (usdValueToSwap > 0) {
          // Calculate the actual token amount to swap based on USD value
          const fromTokenPrice = fromCurrentUsd / currentTokens[fromToken].value;
          const fromTokenAmount = usdValueToSwap / fromTokenPrice;
          
          swaps.push({
            fromToken,
            toToken,
            fromTokenAmount,
            usdValueToSwap,
            fromCurrentUsd,
            fromTargetUsd,
            toCurrentUsd,
            toTargetUsd
          });
          
          console.log(`✅ Added swap: ${fromTokenAmount.toFixed(6)} ${fromToken} → ${toToken} ($${usdValueToSwap.toFixed(2)})`);
        }
      }
    }

    console.log('🔄 Calculated swaps:', swaps);

    // Simulate swap execution
    const executionResults = [];
    for (const swap of swaps) {
      console.log(`Executing: ${swap.fromTokenAmount.toFixed(6)} ${swap.fromToken} → ${swap.toToken} ($${swap.usdValueToSwap.toFixed(2)})`);
      
      // In a real implementation, this would:
      // 1. Create ethers wallet with decrypted private key
      // 2. Approve token spending
      // 3. Execute swap via smart contract
      // 4. Wait for confirmation
      
      executionResults.push({
        swap,
        status: 'simulated',
        transactionHash: '0x' + Math.random().toString(16).substring(2, 66),
        timestamp: new Date().toISOString()
      });
    }

    // Update last execution time
    await UserAutomation.findByIdAndUpdate(automation._id, {
      lastExecution: new Date()
    });

    return NextResponse.json({
      success: true,
      message: 'Automation test completed successfully',
      results: {
        walletAddress,
        portfolioData: {
          totalValue: portfolioData.totalValue,
          currentTokens,
          targetUsdValues,
          overAllocatedTokens,
          underAllocatedTokens
        },
        aiRecommendations: acpData.output.delivery,
        calculatedSwaps: swaps,
        executionResults,
        automationConfig: {
          interval: automation.interval,
          riskProfile: automation.riskProfile,
          gasLimit: automation.gasLimit
        }
      }
    });

  } catch (error) {
    console.error('❌ Automation test error:', error);
    
    return NextResponse.json({
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error occurred',
      timestamp: new Date().toISOString()
    }, { status: 500 });
  }
}
