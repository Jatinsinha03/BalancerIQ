# Automated Portfolio Rebalancing

This feature allows users to automatically rebalance their portfolios using AI recommendations from the ACP (Autonomous Computing Protocol) network.

## How It Works

1. **User Configuration**: Users can set up automated rebalancing through the dashboard:
   - **Interval**: Choose between daily, every 3 days, or weekly rebalancing
   - **Risk Profile**: Select Conservative, Balanced, or Growth strategy
   - **Enable/Disable**: Toggle automation on or off

2. **AI Analysis**: The system uses the ACP buyer agent to get AI recommendations:
   - Fetches current portfolio data from the user's wallet
   - Sends portfolio data to the ACP seller agent
   - Receives AI-generated allocation recommendations

3. **Automatic Execution**: When it's time to rebalance:
   - Calculates required swaps based on current vs target allocation
   - Executes token swaps using the AgentSwap smart contract
   - Logs all transactions for transparency

## Components

### Frontend (Dashboard)
- **Automation Section**: UI for configuring and monitoring automation
- **Service Status**: Shows if the automation service is running
- **Configuration Modal**: Form to set interval and risk profile
- **Execution History**: View past automated rebalancing actions

### Backend Services

#### Database Model (`lib/models/automation.ts`)
```typescript
interface IAutomation {
  walletAddress: string;
  enabled: boolean;
  interval: '1d' | '3d' | '1w';
  riskProfile: 'Conservative' | 'Balanced' | 'Growth';
  nextExecution: Date | null;
  lastExecution: Date | null;
}
```

#### API Endpoints
- `GET /api/automation` - Fetch user's automation configuration
- `POST /api/automation` - Create or update automation settings
- `DELETE /api/automation` - Disable automation
- `GET /api/automation-service` - Check service status
- `POST /api/automation-service` - Start automation service
- `DELETE /api/automation-service` - Stop automation service

#### Automation Service (`scripts/automation-service.ts`)
- **Background Service**: Runs continuously, checking for automations to execute
- **Portfolio Analysis**: Fetches current portfolio data from user wallets
- **AI Integration**: Uses ACP buyer agent to get rebalancing recommendations
- **Swap Execution**: Calculates and executes required token swaps
- **Logging**: Records all automated actions for audit trail

## Setup Instructions

### 1. Start the Automation Service

```bash
# Option 1: Direct execution
node scripts/automation-service.ts

# Option 2: Using the start script
node scripts/start-automation.js

# Option 3: Start via API (from dashboard)
curl -X POST http://localhost:3000/api/automation-service
```

### 2. Configure User Automation

Users can configure automation through the dashboard:

1. Go to the "Automated Swaps" section
2. Click "Enable Automation"
3. Select interval (1 day, 3 days, or 1 week)
4. Choose risk profile (Conservative, Balanced, or Growth)
5. Click "Enable Automation"

### 3. Monitor Automation

- **Service Status**: Check if the automation service is running
- **User Config**: View current automation settings
- **Execution Times**: See when automation last ran and when it will run next
- **Transaction History**: View all automated swaps in the history section

## Security Considerations

⚠️ **Important**: The current implementation includes simulated swap execution. For production use, you would need to implement:

1. **Secure Key Management**: Store user private keys securely (hardware wallets, encrypted storage)
2. **Transaction Validation**: Validate all transactions before execution
3. **Slippage Protection**: Implement maximum slippage limits
4. **Error Handling**: Robust error handling for failed transactions
5. **Rate Limiting**: Prevent excessive automation requests

## Environment Variables

Make sure these environment variables are set:

```env
# MongoDB connection
MONGODB_URI=mongodb://localhost:27017/smart-portfolio

# ACP Configuration
SELLER_ENTITY_ID=your_seller_entity_id
SELLER_NAME_FILTER=NeuroBalance
SERVICE_NAME_FILTER=Rebalance

# NextAuth
NEXTAUTH_URL=http://localhost:3000
NEXTAUTH_SECRET=your_secret

# Flask Backend (for AI predictions)
FLASK_BACKEND_URL=http://127.0.0.1:5001
```

## Troubleshooting

### Service Not Starting
- Check if MongoDB is running
- Verify environment variables are set correctly
- Check console logs for specific error messages

### No AI Recommendations
- Ensure the ACP seller agent is running
- Verify SELLER_ENTITY_ID is correct
- Check Flask backend is accessible

### Swaps Not Executing
- Verify user has sufficient token balances
- Check AgentSwap contract is deployed correctly
- Ensure user has approved token spending

### Automation Not Triggering
- Check if automation is enabled for the user
- Verify nextExecution time has passed
- Ensure automation service is running

## Future Enhancements

1. **Multi-Chain Support**: Extend to other blockchain networks
2. **Advanced Strategies**: More sophisticated rebalancing strategies
3. **Risk Management**: Dynamic risk adjustment based on market conditions
4. **Notification System**: Email/SMS alerts for automation events
5. **Performance Analytics**: Track automation performance and returns
6. **Gas Optimization**: Optimize gas usage for automated transactions
