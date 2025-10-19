import { NextRequest, NextResponse } from "next/server";
import { automationService } from "../../../scripts/automation-service";

// GET - Get automation service status
export async function GET() {
  try {
    return NextResponse.json({
      success: true,
      status: automationService.isRunning ? 'running' : 'stopped',
      message: automationService.isRunning 
        ? 'Automation service is running' 
        : 'Automation service is stopped'
    });
  } catch (error) {
    console.error('Error getting automation service status:', error);
    return NextResponse.json({
      success: false,
      error: 'Failed to get automation service status'
    }, { status: 500 });
  }
}

// POST - Start automation service
export async function POST() {
  try {
    await automationService.start();
    
    return NextResponse.json({
      success: true,
      message: 'Automation service started successfully'
    });
  } catch (error) {
    console.error('Error starting automation service:', error);
    return NextResponse.json({
      success: false,
      error: 'Failed to start automation service'
    }, { status: 500 });
  }
}

// DELETE - Stop automation service
export async function DELETE() {
  try {
    await automationService.stop();
    
    return NextResponse.json({
      success: true,
      message: 'Automation service stopped successfully'
    });
  } catch (error) {
    console.error('Error stopping automation service:', error);
    return NextResponse.json({
      success: false,
      error: 'Failed to stop automation service'
    }, { status: 500 });
  }
}
