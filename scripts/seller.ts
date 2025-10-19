// seller.ts
import 'dotenv/config';
import axios from 'axios';

// Import using the same pattern as acp-buyer.ts
const pkg = require('@virtuals-protocol/acp-node');

// Use the same pattern that worked in acp-buyer.ts
const AcpClient = pkg.default?.default || pkg.default || pkg;
const { AcpContractClient, AcpJobPhases, AcpJob } = pkg;

// Remove debug logs to clean up output

// ===== ENV =====
const SELLER_AGENT_WALLET_ADDRESS = process.env.SELLER_AGENT_WALLET_ADDRESS as `0x${string}`;
const SELLER_ENTITY_ID = Number(process.env.SELLER_ENTITY_ID);
const WHITELISTED_WALLET_PRIVATE_KEY = process.env.WHITELISTED_WALLET_PRIVATE_KEY as `0x${string}`;
const FLASK_BASE_URL = process.env.FLASK_BASE_URL || 'https://lstmrebalancerapp-production-2da0.up.railway.app'; // your Flask app

if (!SELLER_AGENT_WALLET_ADDRESS || !SELLER_ENTITY_ID || !WHITELISTED_WALLET_PRIVATE_KEY) {
  throw new Error('Missing env: SELLER_AGENT_WALLET_ADDRESS, SELLER_ENTITY_ID, WHITELISTED_WALLET_PRIVATE_KEY');
}

// Shape we expect from Buyer
type Requirement = {
  current_portfolio: Record<string, number>; // e.g. { XVS: 0.33, CAKE: 0.34, TWT: 0.33 }
  strategy?: 'Balanced' | 'Growth' | 'Preservation';
};

// Shape we deliver back (your Flask output)
type Advice = {
  new_allocation: Record<string, number>;
  predictions: Array<{ token: string; return_7d: number }>;
};

async function callFlaskRebalance(req: Requirement): Promise<Advice> {
  const url = `${FLASK_BASE_URL.replace(/\/$/, '')}/rebalance`;
  const { data } = await axios.post(url, {
    current_portfolio: req.current_portfolio,
    strategy: req.strategy || 'Balanced',
  }, { timeout: 30_000 });
  if (data?.error) throw new Error(`Flask error: ${data.error}`);
  return data as Advice;
}

async function seller() {
  const client = new AcpClient({
    acpContractClient: await AcpContractClient.build(
      WHITELISTED_WALLET_PRIVATE_KEY,
      SELLER_ENTITY_ID,
      SELLER_AGENT_WALLET_ADDRESS
    ),

    onNewTask: async (job: typeof AcpJob) => {
      if (job.phase === AcpJobPhases.REQUEST &&
          job.memos.find((m: any) => m.nextPhase === AcpJobPhases.NEGOTIATION)) {
        console.log('Responding to job', job.id);
        await job.respond(true);
      } else if (job.phase === AcpJobPhases.TRANSACTION &&
                 job.memos.find((m: any) => m.nextPhase === AcpJobPhases.EVALUATION)) {
        console.log('Delivering job', job.id);
        
        // Extract job parameters from the job payload - check multiple possible locations
        console.log('Full job object keys:', Object.keys(job));
        console.log('job.requirement:', job.requirement);
        console.log('job.payload:', job.payload);
        console.log('job.context:', job.context);
        console.log('job.memos:', job.memos);
        
        // Extract payload from job.requirement (as shown in console logs)
        let jobPayload = job.requirement || {};
        
        // For portfolio rebalancing, extract the portfolio data
        const { current_portfolio, strategy } = jobPayload as any;
        
        console.log('Job payload:', jobPayload);
        
        // Check for missing required parameters
        if (!current_portfolio) {
          const errorResult = {
            error: 'Missing required parameters',
            missing_parameters: ['current_portfolio'],
            provided_payload: jobPayload
          };
          
          await job.deliver({ 
            type: 'json', 
            value: JSON.stringify(errorResult) 
          });
          
          console.log('Delivered error result:', errorResult);
          return;
        }
        
        // Call Flask rebalancing API
        try {
          const advice = await callFlaskRebalance({
            current_portfolio,
            strategy: strategy || 'Balanced'
          });
          
          // Deliver the rebalancing result as JSON
          await job.deliver({ 
            type: 'json', 
            value: JSON.stringify(advice) 
          });
          
          console.log('Delivered rebalancing result:', advice);
        } catch (error) {
          console.error('Flask API error:', error);
          const errorResult = {
            error: 'Flask API call failed',
            details: error instanceof Error ? error.message : 'Unknown error'
          };
          
          await job.deliver({ 
            type: 'json', 
            value: JSON.stringify(errorResult) 
          });
        }
      }
    },
  });

  console.log('SELLER BIND', { entityId: SELLER_ENTITY_ID, wallet: SELLER_AGENT_WALLET_ADDRESS });
  console.log('Seller client started.');
}

seller().catch(console.error);
