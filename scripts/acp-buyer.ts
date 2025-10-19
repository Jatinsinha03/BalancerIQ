// acp-buyer.ts
import 'dotenv/config';

// Import using the pattern that worked in our test
const pkg = require('@virtuals-protocol/acp-node');

// Use the same pattern that worked in test-acp-connection.js
const AcpClient = pkg.default?.default || pkg.default || pkg;
const { AcpContractClient, AcpJobPhases, AcpJob, AcpAgentSort, AcpGraduationStatus, AcpOnlineStatus, MemoType } = pkg;

// Remove debug logs to clean up output

/** -------------------- Types -------------------- **/

// (1) What YOUR Flask Seller expects
export type FlaskSellerRequirement = {
  current_portfolio: Record<string, number>; // e.g. { XVS: 0.33, CAKE: 0.34, TWT: 0.33 }
  strategy?: 'Balanced' | 'Growth' | 'Preservation';
};

// (2) What YOUR Flask Seller returns
export type FlaskSellerDelivery = {
  new_allocation: Record<string, number>;
  predictions: Array<{ token: string; return_7d: number }>;
};

// (3) Keep your generic “buyer policy” if you still need it elsewhere (optional)
export type BuyerPolicy = {
  wallet: `0x${string}`;     // user wallet to rebalance
  chain_id: number;          // 97 for BSC Testnet, etc.
  universe: string[];        // e.g., ["BUSD","WBNB","CAKE"]
  risk_budget?: number;      // 0..1
  drift_threshold_bps?: number;
  min_trade_usd?: number;
  max_slippage_bps?: number;
  constraints?: {
    token_allowlist?: string[];
    daily_spend_cap_usd?: number;
  };
  telemetry?: boolean;
};

// (4) Run parameters for this buyer call
export type RunBuyerParams = {
  // Identify seller to hire
  sellerEntityId?: number;               // strict targeting (recommended)
  sellerNameFilter?: string;             // fallback keyword search
  serviceNameFilter?: string;            // e.g., "AI Portfolio Rebalance (BNB Chain)"

  // The EXACT payload your Flask Seller needs:
  sellerRequirement: FlaskSellerRequirement;

  // Optional extra policy/settings you might want to keep (not sent to seller)
  buyerPolicy?: BuyerPolicy;

  // Callback with Flask delivery (already parsed) + raw memo payload
  onAdvice: (delivery: FlaskSellerDelivery | undefined, rawDelivery?: any) => Promise<void> | void;

  // Job expiry + logging
  expiresInMs?: number;                  // default 30 min
  verbose?: boolean;
};

/** -------------------- Env -------------------- **/

const BUYER_AGENT_WALLET_ADDRESS = process.env.BUYER_AGENT_WALLET_ADDRESS as `0x${string}`;
const BUYER_ENTITY_ID = Number(process.env.BUYER_ENTITY_ID);
const WHITELISTED_WALLET_PRIVATE_KEY = process.env.WHITELISTED_WALLET_PRIVATE_KEY as `0x${string}`;
// SELLER_ENTITY_ID is now passed as a parameter to runBuyerOnce

if (!BUYER_AGENT_WALLET_ADDRESS || !BUYER_ENTITY_ID || !WHITELISTED_WALLET_PRIVATE_KEY) {
  throw new Error('Missing env: BUYER_AGENT_WALLET_ADDRESS, BUYER_ENTITY_ID, WHITELISTED_WALLET_PRIVATE_KEY');
}

/** -------------------- Main flow -------------------- **/

export async function runBuyerOnce(opts: RunBuyerParams) {
  const {
    sellerEntityId,
    sellerNameFilter = '',
    serviceNameFilter = '',
    sellerRequirement,             // <-- the Flask-shaped requirement
    onAdvice,
    expiresInMs = 30 * 60 * 1000,
    verbose = true,
  } = opts;

  // Build ACP client bound to your Buyer agent
  const client = new AcpClient({
    acpContractClient: await AcpContractClient.build(
      WHITELISTED_WALLET_PRIVATE_KEY,   // controller EOA private key
      BUYER_ENTITY_ID,                  // buyer entity id
      BUYER_AGENT_WALLET_ADDRESS        // buyer smart account address
    ),

    // Auto-pay and finalize
    onNewTask: async (job: any) => {
      try {
        if (verbose) console.log('[ACP][Buyer] onNewTask phase=', job.phase, 'jobId=', job.id);

        if (
          job.phase === AcpJobPhases.NEGOTIATION &&
          job.memos?.find((m: any) => m.nextPhase === AcpJobPhases.TRANSACTION)
        ) {
          if (verbose) console.log(`[ACP][Buyer] Paying job ${job.id} price=`, job.price);
          await job.pay(job.price);
          if (verbose) console.log(`[ACP][Buyer] Job ${job.id} paid`);
        }

        if (job.phase === AcpJobPhases.REJECTED) {
          console.error(`[ACP][Buyer] Job ${job.id} rejected`);
        }
      } catch (e) {
        console.error('[ACP][Buyer] onNewTask error', e);
      }
    },

    onEvaluate: async (job: any) => {
      try {
        if (verbose) console.log('[ACP][Buyer] onEvaluate for job', job.id);

        // Find the delivery memo and parse it as FlaskSellerDelivery
        let parsed: FlaskSellerDelivery | undefined;
        
        // Look for the latest delivery memo (type 0 with JSON content)
        const deliverMemo = job.memos?.slice().reverse().find((m: any) => 
          m?.type === 0 && m?.content && m.content.includes('"type":"json"')
        );
        
        if (verbose) {
          console.log('[ACP][Buyer] Looking for delivery memo...');
          console.log('[ACP][Buyer] All memos:', job.memos?.map((m: any) => ({ 
            id: m.id, 
            type: m.type, 
            content: m.content?.substring(0, 100) + '...' 
          })));
          console.log('[ACP][Buyer] Found delivery memo:', deliverMemo);
          console.log('[ACP][Buyer] Full delivery memo raw:', JSON.stringify(deliverMemo, null, 2));
        }

        if (deliverMemo?.content) {
          try {
            // Parse the delivery content which contains the payload
            const deliveryData = JSON.parse(deliverMemo.content);
            console.log('[ACP][Buyer] Delivery data:', deliveryData);

            // If it's JSON, parse the value
            if (deliveryData.type === 'json') {
              let parsedValue: any = deliveryData.value;
              try {
                parsedValue = typeof deliveryData.value === 'string' 
                  ? JSON.parse(deliveryData.value) 
                  : deliveryData.value;
              } catch {
                // keep raw string if it isn't valid JSON
              }
              
              if (parsedValue?.new_allocation && parsedValue?.predictions) {
                parsed = parsedValue as FlaskSellerDelivery;
                if (verbose) console.log('[ACP][Buyer] ✅ Successfully parsed delivery:', parsed);
              } else {
                console.warn('[ACP][Buyer] JSON delivered but missing expected keys:', parsedValue);
              }
            }
          } catch (e) {
            console.error('[ACP][Buyer] Error parsing delivery content:', e);
          }
        }

        // Invoke your callback with parsed delivery (or undefined) and raw payload
        try {
          await onAdvice(parsed, deliverMemo?.payload);
        } catch (cbErr) {
          console.error('[ACP][Buyer] onAdvice callback error', cbErr);
        }

        // Approve delivery
        await job.evaluate(true, 'Buyer approved delivery');
        if (verbose) console.log(`[ACP][Buyer] Job ${job.id} evaluated ✅`);
      } catch (e) {
        console.error('[ACP][Buyer] onEvaluate error', e);
      }
    },
  });

  if (verbose) console.log('[ACP][Buyer] Client ready. Discovering seller…');

  // First try to find the seller by entity ID if provided
  let chosenAgent: any = null;
  
  if (sellerEntityId && Number.isFinite(sellerEntityId)) {
    if (verbose) console.log(`[ACP][Buyer] Looking for seller by entity ID: ${sellerEntityId}`);
    console.log("Getting all agents by name");
    const allAgents = await client.browseAgents(sellerNameFilter, {
      cluster: '', // set your cluster name here if needed
      sort_by: [AcpAgentSort.SUCCESSFUL_JOB_COUNT],
      top_k: 5,
      graduationStatus: AcpGraduationStatus.ALL,
      onlineStatus: AcpOnlineStatus.ALL,
    });
    
    if (verbose) {
      console.log(`[ACP][Buyer] browseAgents result:`, allAgents);
      console.log(`[ACP][Buyer] browseAgents type:`, typeof allAgents);
      console.log(`[ACP][Buyer] browseAgents is array:`, Array.isArray(allAgents));
    }
    
    if (!allAgents || !Array.isArray(allAgents)) {
      if (verbose) console.log(`[ACP][Buyer] ❌ browseAgents returned invalid result:`, allAgents);
    } else {
      chosenAgent = allAgents.find((a: any) => a.id === sellerEntityId);
    }
    
    if (chosenAgent) {
      if (verbose) {
        console.log(`[ACP][Buyer] ✅ Found seller by entity ID: ${chosenAgent.name} (ID: ${chosenAgent.id})`);
        console.log(`[ACP][Buyer] Agent object keys:`, Object.keys(chosenAgent));
        console.log(`[ACP][Buyer] Agent offerings:`, chosenAgent.offerings);
        console.log(`[ACP][Buyer] Agent offerings type:`, typeof chosenAgent.offerings);
        console.log(`[ACP][Buyer] Agent offerings length:`, chosenAgent.offerings?.length);
      }
    } else {
      if (verbose) console.log(`[ACP][Buyer] ❌ Seller with entity ID ${sellerEntityId} not found`);
    }
  }

  // If not found by entity ID, fall back to name-based search
  if (!chosenAgent) {
    if (verbose) console.log(`[ACP][Buyer] Falling back to name-based search for "${sellerNameFilter}"`);
    
    let agents = await client.browseAgents(sellerNameFilter, {
      cluster: '', // set your cluster name here if needed
      sort_by: [AcpAgentSort.SUCCESSFUL_JOB_COUNT],
      top_k: 5,
      graduationStatus: AcpGraduationStatus.ALL,
      onlineStatus: AcpOnlineStatus.ALL,
    });

    // Safety check for browseAgents result
    if (!agents || !Array.isArray(agents)) {
      if (verbose) console.log(`[ACP][Buyer] ❌ browseAgents returned invalid result:`, agents);
      agents = [];
    }

    // If no agents found or none match the name, search all agents
    if (!agents?.length || !agents.some((a: any) => a.name?.toLowerCase().includes(sellerNameFilter.toLowerCase()))) {
      if (verbose) console.log(`[ACP][Buyer] No agents found matching "${sellerNameFilter}", searching all agents...`);
      const allAgents2 = await client.browseAgents('', {
        cluster: '', // set your cluster name here if needed
        sort_by: [AcpAgentSort.SUCCESSFUL_JOB_COUNT],
        top_k: 5,
        graduationStatus: AcpGraduationStatus.ALL,
        onlineStatus: AcpOnlineStatus.ALL,
      });
      agents = (allAgents2 && Array.isArray(allAgents2)) ? allAgents2 : [];
    }

    if (!agents?.length) {
      throw new Error(`No agents found for "${sellerNameFilter}".`);
    }

    if (verbose) {
      console.log(`[ACP][Buyer] Available agents (${agents.length} total):`);
      agents.forEach((agent: any, i: number) => {
        const nameMatch = agent.name?.toLowerCase().includes(sellerNameFilter.toLowerCase()) ? '⭐' : '  ';
        console.log(`${nameMatch}${i + 1}. ${agent.name} (ID: ${agent.id})`);
        if (agent.offerings?.length) {
          console.log(`     Offerings: ${agent.offerings.map((o: any) => o.name).join(', ')}`);
        }
      });
      console.log(`[ACP][Buyer] Looking for agent: "${sellerNameFilter}"`);
      console.log(`[ACP][Buyer] Looking for service: "${serviceNameFilter}"`);
    }

    // Try to find agent by exact name first
    chosenAgent = agents.find((a: any) => 
      a.name?.toLowerCase() === sellerNameFilter.toLowerCase()
    );

    // If no exact name match, try partial name match
    if (!chosenAgent) {
      chosenAgent = agents.find((a: any) => 
        a.name?.toLowerCase().includes(sellerNameFilter.toLowerCase())
      );
    }

    // If still no name match, try to find by service offering (using 'offerings' like working code)
    if (!chosenAgent) {
      chosenAgent = agents.find((a: any) =>
        (a.offerings || []).some((o: any) =>
          (o.name || '').toLowerCase().includes(serviceNameFilter.toLowerCase())
        )
      );
    }

    // Fallback to first agent if still nothing found
    if (!chosenAgent) {
      chosenAgent = agents[0];
      if (verbose) console.log(`[ACP][Buyer] ⚠️ No matching agent found, using first available: ${chosenAgent.name}`);
    }
  }

  // Ensure we have a valid agent
  if (!chosenAgent) {
    throw new Error('No seller agent found. Check SELLER_ENTITY_ID or sellerNameFilter.');
  }

  // Find the best offering with proper null checks
  // Use 'offerings' property name (matching working code)
  const jobOfferings = chosenAgent?.jobOfferings || [];
  
  if (verbose) {
    console.log(`[ACP][Buyer] Available offerings:`, jobOfferings);
    console.log(`[ACP][Buyer] Looking for service: "${serviceNameFilter}"`);
  }
  
  let chosenOffering = jobOfferings.find((o: any) =>
    (o.name || '').toLowerCase() === serviceNameFilter.toLowerCase()
  );

  // If no exact service match, try partial match
  if (!chosenOffering) {
    chosenOffering = jobOfferings.find((o: any) =>
      (o.name || '').toLowerCase().includes(serviceNameFilter.toLowerCase())
    );
  }

  // Fallback to first offering
  if (!chosenOffering) {
    chosenOffering = jobOfferings[0];
    if (verbose) console.log(`[ACP][Buyer] ⚠️ No matching service found, using first available: ${chosenOffering?.name}`);
  }

  if (verbose) {
    console.log(`[ACP][Buyer] Chosen agent offerings:`, jobOfferings.map((o: any) => o.name));
  }

  if (!chosenOffering) {
    throw new Error(`Chosen agent "${chosenAgent?.name}" has no matching offering. Add a Service in ACP Builder.`);
  }

  if (verbose) {
    console.log('[ACP][Buyer] Chosen agent:', {
      name: chosenAgent?.name,
      entityId: chosenAgent?.id,
      offerings: (chosenAgent?.offerings || []).map((o: any) => o.name),
    });
    console.log('[ACP][Buyer] Using service:', chosenOffering.name);
  }

  // IMPORTANT: send the **Flask-shaped** requirement to Seller
  const expiry = new Date(Date.now() + expiresInMs);
  const jobId = await chosenOffering.initiateJob(
    sellerRequirement,               // <<---- THIS matches your Flask app schema
    BUYER_AGENT_WALLET_ADDRESS,      // evaluator (buyer address)
    new Date(Date.now() + 1000 * 60 * 30)
  );

  console.log(`🚀 [ACP][Buyer] Job ${jobId} initiated (expires ${expiry.toISOString()})`);
  return { jobId };
}
