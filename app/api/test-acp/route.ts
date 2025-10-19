import 'dotenv/config';
import { NextRequest, NextResponse } from "next/server";
import { runBuyerOnce, FlaskSellerDelivery } from "../../../scripts/acp-buyer";

export async function POST(req: NextRequest) {
  try {
    const { 
      sellerEntityId, 
      sellerNameFilter = "NeuroBalance",
      serviceNameFilter = "Rebalance",
      walletAddress,
      realPortfolio
    } = await req.json();

    // Use real portfolio data if provided, otherwise use sample data
    let portfolioData;
    let strategy;

    if (realPortfolio && walletAddress) {
      // Use real portfolio data
      portfolioData = realPortfolio.current_portfolio;
      strategy = realPortfolio.strategy;
    } else {
      // Fallback to sample data for testing
      portfolioData = {
        XVS: 0.33,
        CAKE: 0.34,
        TWT: 0.33
      };
      strategy = 'Balanced';
    }

    const requirement = {
      current_portfolio: portfolioData,
      strategy: strategy as const
    };

    console.log('🚀 Starting ACP Buyer Test with data:', requirement);

    let deliveryResult: FlaskSellerDelivery | undefined;
    let rawDelivery: any;
    let errorMessage: string | null = null;

    // Run the buyer agent
    const result = await runBuyerOnce({
      sellerEntityId: sellerEntityId ? Number(sellerEntityId) : undefined,
      sellerNameFilter,
      serviceNameFilter,
      sellerRequirement: requirement,
      expiresInMs: 10 * 60 * 1000, // 10 minutes
      verbose: true,
      
      onAdvice: async (delivery: FlaskSellerDelivery | undefined, rawPayload?: any) => {
        console.log('📊 ACP Buyer received advice:', delivery);
        deliveryResult = delivery;
        rawDelivery = rawPayload;
        
        if (delivery) {
          console.log('✅ Parsed delivery successfully:');
          console.log('- New allocation:', delivery.new_allocation);
          console.log('- Predictions:', delivery.predictions);
        } else {
          console.log('⚠️ No valid delivery received');
        }
      }
    });

    // Wait for job completion with timeout
    const maxWaitTime = 10 * 60 * 1000; // 10 minutes
    const checkInterval = 2000; // 2 seconds
    let elapsedTime = 0;

    while (elapsedTime < maxWaitTime && !deliveryResult) {
      await new Promise(resolve => setTimeout(resolve, checkInterval));
      elapsedTime += checkInterval;
      
      if (elapsedTime % 10000 === 0) { // Log every 10 seconds
        console.log(`[POST] Waiting for job ${result.jobId} completion... ${elapsedTime/1000}s elapsed`);
      }
    }

    if (!deliveryResult) {
      console.log(`[POST] Job ${result.jobId} timed out after ${elapsedTime/1000}s`);
    }

    return NextResponse.json({
      success: true,
      message: deliveryResult ? "ACP Buyer test completed with delivery" : "ACP Buyer test completed but no delivery received",
      input: {
        sellerEntityId,
        sellerNameFilter,
        serviceNameFilter,
        requirement,
        walletAddress: walletAddress || 'sample'
      },
      output: {
        jobId: result.jobId,
        delivery: deliveryResult,
        rawDelivery: rawDelivery,
        hasDelivery: !!deliveryResult,
        waitTimeSeconds: elapsedTime / 1000
      },
      timestamp: new Date().toISOString()
    });

  } catch (error) {
    console.error('❌ ACP Buyer test error:', error);
    
    return NextResponse.json({
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error occurred',
      timestamp: new Date().toISOString()
    }, { status: 500 });
  }
}

// GET endpoint for testing without POST body
export async function GET() {
  try {
    console.log('🚀 Starting ACP Buyer Test (GET) with default values');

    // Sample portfolio data for testing
    const samplePortfolio = {
      XVS: 0.25,
      CAKE: 0.50,
      TWT: 0.25
    };

    const sampleRequirement = {
      current_portfolio: samplePortfolio,
      strategy: 'Growth' as const
    };

    let deliveryResult: FlaskSellerDelivery | undefined;
    let rawDelivery: any;

    // Run the buyer agent with default values - search by entity ID first, then name
    const result = await runBuyerOnce({
      sellerEntityId: Number(process.env.SELLER_ENTITY_ID) || undefined,
      sellerNameFilter: "NeuroBalance", // Search for agent with this exact name
      serviceNameFilter: "Rebalance",
      sellerRequirement: sampleRequirement,
      expiresInMs: 5 * 60 * 1000, // 5 minutes
      verbose: true,
      
      onAdvice: async (delivery: FlaskSellerDelivery | undefined, rawPayload?: any) => {
        console.log('📊 ACP Buyer received advice (GET):', delivery);
        deliveryResult = delivery;
        rawDelivery = rawPayload;
      }
    });

    // Wait for job completion with timeout
    const maxWaitTime = 5 * 60 * 1000; // 5 minutes
    const checkInterval = 2000; // 2 seconds
    let elapsedTime = 0;

    while (elapsedTime < maxWaitTime && !deliveryResult) {
      await new Promise(resolve => setTimeout(resolve, checkInterval));
      elapsedTime += checkInterval;
      
      if (elapsedTime % 10000 === 0) { // Log every 10 seconds
        console.log(`[GET] Waiting for job ${result.jobId} completion... ${elapsedTime/1000}s elapsed`);
      }
    }

    if (!deliveryResult) {
      console.log(`[GET] Job ${result.jobId} timed out after ${elapsedTime/1000}s`);
    }

    return NextResponse.json({
      success: true,
      message: deliveryResult ? "ACP Buyer test completed with delivery (GET)" : "ACP Buyer test completed but no delivery received (GET)",
      input: {
        sellerNameFilter: "NeuroBalance",
        serviceNameFilter: "Rebalance",
        sampleRequirement
      },
      output: {
        jobId: result.jobId,
        delivery: deliveryResult,
        rawDelivery: rawDelivery,
        hasDelivery: !!deliveryResult,
        waitTimeSeconds: elapsedTime / 1000
      },
      timestamp: new Date().toISOString()
    });

  } catch (error) {
    console.error('❌ ACP Buyer test error (GET):', error);
    
    return NextResponse.json({
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error occurred',
      timestamp: new Date().toISOString()
    }, { status: 500 });
  }
}
