import { NextRequest, NextResponse } from "next/server";
import dbConnect from "@/lib/dbConnect";
import UserAutomation from "@/lib/models/user-automation";
import { decryptPrivateKey } from "@/lib/encryption";
import { ethers } from 'ethers';

// AgentSwap Contract ABI
const AGENT_SWAP_ABI = [
  "function swapTokenForToken(address tokenIn, address tokenOut, uint256 amountIn, uint256 amountOutMin, address to) public",
  "function swapTokenForBnb(address tokenIn, uint256 amountIn, uint256 amountOutMin, address to) public",
];

// ERC20 ABI for approvals
const ERC20_ABI = [
  "function approve(address spender, uint256 amount) public returns (bool)",
  "function allowance(address owner, address spender) public view returns (uint256)",
  "function balanceOf(address account) public view returns (uint256)",
  "function decimals() public view returns (uint8)"
];

// Token addresses
const TOKEN_ADDRESSES = {
  TWT: "0x4B0F1812e5Df2A09796481Ff14017e6005508003",
  XVS: "0xcF6BB5389c92Bdda8a3747Ddb454cB7a64626C63", 
  CAKE: "0x0E09FaBB73Bd3Ade0a17ECC321fD13a19e81cE82",
  BNB: "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c"
};

const AGENT_SWAP_ADDRESS = "0x68968df4228561004a4EdFA54fc7193B0238A55D";

// Test endpoint to execute a real swap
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

    // Decrypt the private key
    let privateKey: string;
    try {
      privateKey = decryptPrivateKey(automation.encryptedPrivateKey, automation.salt, password || 'hello123@#');
    } catch (error) {
      return NextResponse.json({
        success: false,
        error: 'Failed to decrypt private key. Invalid password.'
      }, { status: 400 });
    }

    // Set up provider and wallet
    const provider = new ethers.JsonRpcProvider('https://bsc-dataseed.binance.org/');
    const wallet = new ethers.Wallet(privateKey, provider);

    console.log('🔐 Wallet connected:', wallet.address);

    // Get portfolio data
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

    // Get AI recommendations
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

    // Calculate swaps using the same logic
    const currentTokens = portfolioData.allocation.reduce((acc: any, token: any) => {
      acc[token.symbol] = {
        value: token.value,
        usdValue: token.usdValue,
        percentage: token.percentage
      };
      return acc;
    }, {});

    const totalUsdValue = portfolioData.totalValue;
    const targetUsdValues = Object.entries(acpData.output.delivery.new_allocation).reduce((acc: any, [symbol, allocation]: [string, any]) => {
      acc[symbol] = allocation * totalUsdValue;
      return acc;
    }, {});

    // Find over/under allocated tokens
    const overAllocatedTokens = Object.keys(currentTokens)
      .filter(symbol => currentTokens[symbol].usdValue > (targetUsdValues[symbol] || 0))
      .sort((a, b) => (currentTokens[b].usdValue - (targetUsdValues[b] || 0)) - (currentTokens[a].usdValue - (targetUsdValues[a] || 0)));

    const underAllocatedTokens = Object.keys(currentTokens)
      .filter(symbol => currentTokens[symbol].usdValue < (targetUsdValues[symbol] || 0))
      .sort((a, b) => ((targetUsdValues[b] || 0) - currentTokens[b].usdValue) - ((targetUsdValues[a] || 0) - currentTokens[a].usdValue));

    if (overAllocatedTokens.length === 0 || underAllocatedTokens.length === 0) {
      return NextResponse.json({
        success: true,
        message: 'No swaps needed - portfolio is already balanced',
        results: {
          currentTokens,
          targetUsdValues,
          overAllocatedTokens,
          underAllocatedTokens
        }
      });
    }

    // Execute the first swap
    const fromToken = overAllocatedTokens[0];
    const toToken = underAllocatedTokens[0];
    
    const fromCurrentUsd = currentTokens[fromToken].usdValue;
    const fromTargetUsd = targetUsdValues[fromToken] || 0;
    const toCurrentUsd = currentTokens[toToken].usdValue;
    const toTargetUsd = targetUsdValues[toToken] || 0;
    
    const usdValueToSwap = Math.min(fromCurrentUsd - fromTargetUsd, toTargetUsd - toCurrentUsd);
    const fromTokenPrice = fromCurrentUsd / currentTokens[fromToken].value;
    const fromTokenAmount = usdValueToSwap / fromTokenPrice;

    console.log(`🔄 Executing swap: ${fromTokenAmount.toFixed(6)} ${fromToken} → ${toToken} ($${usdValueToSwap.toFixed(2)})`);

    // Get token addresses
    const fromTokenAddress = TOKEN_ADDRESSES[fromToken as keyof typeof TOKEN_ADDRESSES];
    const toTokenAddress = TOKEN_ADDRESSES[toToken as keyof typeof TOKEN_ADDRESSES];

    if (!fromTokenAddress || !toTokenAddress) {
      return NextResponse.json({
        success: false,
        error: `Token addresses not found for ${fromToken} or ${toToken}`
      }, { status: 400 });
    }

    // Create contract instances
    const contract = new ethers.Contract(AGENT_SWAP_ADDRESS, AGENT_SWAP_ABI, wallet);
    const tokenContract = new ethers.Contract(fromTokenAddress, ERC20_ABI, wallet);

    // Check token decimals
    const decimals = await tokenContract.decimals();
    console.log(`📊 Token decimals: ${decimals}`);
    const amountIn = ethers.parseUnits(fromTokenAmount.toFixed(Number(decimals)), Number(decimals));

    console.log(`📝 Amount to swap: ${fromTokenAmount.toFixed(6)} ${fromToken} (${amountIn.toString()} wei)`);

    // Check current allowance
    const currentAllowance = await tokenContract.allowance(wallet.address, AGENT_SWAP_ADDRESS);
    console.log(`🔍 Current allowance: ${ethers.formatUnits(currentAllowance, Number(decimals))} ${fromToken}`);

    let approveTx;
    if (BigInt(currentAllowance) < BigInt(amountIn)) {
      console.log(`🔓 Approving ${fromToken} for AgentSwap contract...`);
      const maxApproval = ethers.parseUnits("999999999", Number(decimals));
      approveTx = await tokenContract.approve(AGENT_SWAP_ADDRESS, maxApproval);
      await approveTx.wait();
      console.log(`✅ Approval transaction confirmed: ${approveTx.hash}`);
    } else {
      console.log(`✅ ${fromToken} already approved`);
    }

    // Execute the swap
    console.log(`🔄 Executing swap transaction...`);
    const swapTx = await contract.swapTokenForToken(
      fromTokenAddress,
      toTokenAddress,
      amountIn,
      0, // amountOutMin (no slippage protection for testing)
      wallet.address,
      { gasLimit: automation.gasLimit }
    );

    console.log(`📝 Swap transaction submitted: ${swapTx.hash}`);
    const receipt = await swapTx.wait();
    console.log(`✅ Swap transaction confirmed: ${receipt?.hash}`);

    return NextResponse.json({
      success: true,
      message: 'Real swap executed successfully',
      results: {
        walletAddress: wallet.address,
        swap: {
          fromToken,
          toToken,
          fromTokenAmount,
          usdValueToSwap,
          fromTokenAddress,
          toTokenAddress
        },
        transactions: {
          approval: approveTx?.hash || 'Already approved',
          swap: swapTx.hash
        },
        gasUsed: receipt?.gasUsed ? receipt.gasUsed.toString() : 'Unknown'
      }
    });

  } catch (error) {
    console.error('❌ Real swap error:', error);
    
    return NextResponse.json({
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error occurred',
      timestamp: new Date().toISOString()
    }, { status: 500 });
  }
}
