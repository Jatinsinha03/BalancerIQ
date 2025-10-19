import { NextRequest, NextResponse } from "next/server";
import dbConnect from "@/lib/dbConnect";
import UserAutomation from "@/lib/models/user-automation";
import { encryptPrivateKey, decryptPrivateKey } from "@/lib/encryption";

// GET - Fetch automation configuration
export async function GET(request: NextRequest) {
  try {
    await dbConnect();
    
    const { searchParams } = new URL(request.url);
    const walletAddress = searchParams.get('walletAddress');
    
    if (!walletAddress) {
      return NextResponse.json({
        success: false,
        error: 'Wallet address is required'
      }, { status: 400 });
    }

    const automation = await UserAutomation.findOne({ 
      walletAddress: walletAddress.toLowerCase() 
    });

    if (!automation) {
      return NextResponse.json({
        success: false,
        message: 'No automation configuration found'
      });
    }

    return NextResponse.json({
      success: true,
      config: {
        enabled: automation.enabled,
        interval: automation.interval,
        riskProfile: automation.riskProfile,
        nextExecution: automation.nextExecution?.toISOString() || null,
        lastExecution: automation.lastExecution?.toISOString() || null,
        hasEncryptedKey: !!automation.encryptedPrivateKey,
        gasLimit: automation.gasLimit
      }
    });

  } catch (error) {
    console.error('Error fetching automation config:', error);
    return NextResponse.json({
      success: false,
      error: 'Failed to fetch automation configuration'
    }, { status: 500 });
  }
}

// POST - Create or update automation configuration
export async function POST(request: NextRequest) {
  try {
    await dbConnect();
    
    const { 
      walletAddress, 
      config, 
      privateKey, 
      password 
    } = await request.json();
    
    if (!walletAddress || !config) {
      return NextResponse.json({
        success: false,
        error: 'Wallet address and config are required'
      }, { status: 400 });
    }

    const { 
      enabled, 
      interval, 
      riskProfile,
      gasLimit = 500000
    } = config;

    // Calculate next execution time
    let nextExecution: Date | null = null;
    if (enabled) {
      const now = new Date();
      const intervalMs = interval === '1d' ? 24 * 60 * 60 * 1000 :
                        interval === '3d' ? 3 * 24 * 60 * 60 * 1000 :
                        7 * 24 * 60 * 60 * 1000; // 1 week
      
      nextExecution = new Date(now.getTime() + intervalMs);
    }

    // Encrypt private key if provided
    let encryptedPrivateKey: string | undefined;
    let salt: string | undefined;

    if (privateKey && password) {
      const encrypted = encryptPrivateKey(privateKey, password);
      encryptedPrivateKey = encrypted.encrypted;
      salt = encrypted.salt;
    }

    const updateData: any = {
      enabled,
      interval,
      riskProfile,
      nextExecution,
      gasLimit,
      ...(enabled && !await UserAutomation.findOne({ walletAddress: walletAddress.toLowerCase() }) ? { lastExecution: null } : {})
    };

    // Only update encrypted data if provided
    if (encryptedPrivateKey && salt) {
      updateData.encryptedPrivateKey = encryptedPrivateKey;
      updateData.salt = salt;
    }

    const automation = await UserAutomation.findOneAndUpdate(
      { walletAddress: walletAddress.toLowerCase() },
      updateData,
      { 
        upsert: true, 
        new: true,
        runValidators: true
      }
    );

    return NextResponse.json({
      success: true,
      config: {
        enabled: automation.enabled,
        interval: automation.interval,
        riskProfile: automation.riskProfile,
        nextExecution: automation.nextExecution?.toISOString() || null,
        lastExecution: automation.lastExecution?.toISOString() || null,
        hasEncryptedKey: !!automation.encryptedPrivateKey,
        gasLimit: automation.gasLimit
      }
    });

  } catch (error) {
    console.error('Error saving automation config:', error);
    return NextResponse.json({
      success: false,
      error: 'Failed to save automation configuration'
    }, { status: 500 });
  }
}

// DELETE - Remove automation configuration
export async function DELETE(request: NextRequest) {
  try {
    await dbConnect();
    
    const { walletAddress } = await request.json();
    
    if (!walletAddress) {
      return NextResponse.json({
        success: false,
        error: 'Wallet address is required'
      }, { status: 400 });
    }

    const result = await UserAutomation.findOneAndDelete({ 
      walletAddress: walletAddress.toLowerCase() 
    });

    if (!result) {
      return NextResponse.json({
        success: false,
        error: 'Automation configuration not found'
      }, { status: 404 });
    }

    return NextResponse.json({
      success: true,
      message: 'Automation configuration deleted successfully'
    });

  } catch (error) {
    console.error('Error deleting automation config:', error);
    return NextResponse.json({
      success: false,
      error: 'Failed to delete automation configuration'
    }, { status: 500 });
  }
}

// PATCH - Update private key for existing automation
export async function PATCH(request: NextRequest) {
  try {
    await dbConnect();
    
    const { walletAddress, privateKey, password, currentPassword } = await request.json();
    
    if (!walletAddress || !privateKey || !password) {
      return NextResponse.json({
        success: false,
        error: 'Wallet address, private key, and password are required'
      }, { status: 400 });
    }

    const automation = await UserAutomation.findOne({ 
      walletAddress: walletAddress.toLowerCase() 
    });

    if (!automation) {
      return NextResponse.json({
        success: false,
        error: 'Automation configuration not found'
      }, { status: 404 });
    }

    // Verify current password if private key already exists
    if (automation.encryptedPrivateKey && currentPassword) {
      try {
        decryptPrivateKey(automation.encryptedPrivateKey, automation.salt, currentPassword);
      } catch {
        return NextResponse.json({
          success: false,
          error: 'Current password is incorrect'
        }, { status: 400 });
      }
    }

    // Encrypt new private key
    const encrypted = encryptPrivateKey(privateKey, password);

    await UserAutomation.findByIdAndUpdate(automation._id, {
      encryptedPrivateKey: encrypted.encrypted,
      salt: encrypted.salt
    });

    return NextResponse.json({
      success: true,
      message: 'Private key updated successfully'
    });

  } catch (error) {
    console.error('Error updating private key:', error);
    return NextResponse.json({
      success: false,
      error: 'Failed to update private key'
    }, { status: 500 });
  }
}