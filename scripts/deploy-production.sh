#!/bin/bash

# BalancerIQ Production Deployment Script
# This script handles the complete deployment process including all services

set -e  # Exit on any error

echo "🚀 Starting BalancerIQ Production Deployment..."

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

# Function to print colored output
print_status() {
    echo -e "${BLUE}[INFO]${NC} $1"
}

print_success() {
    echo -e "${GREEN}[SUCCESS]${NC} $1"
}

print_warning() {
    echo -e "${YELLOW}[WARNING]${NC} $1"
}

print_error() {
    echo -e "${RED}[ERROR]${NC} $1"
}

# Check if required environment variables are set
check_env_vars() {
    print_status "Checking environment variables..."
    
    required_vars=(
        "NEXTAUTH_SECRET"
        "MONGODB_URI"
        "NEXTAUTH_URL"
        "BUYER_AGENT_WALLET_ADDRESS"
        "BUYER_ENTITY_ID"
        "SELLER_AGENT_WALLET_ADDRESS"
        "SELLER_ENTITY_ID"
        "WHITELISTED_WALLET_PRIVATE_KEY"
    )
    
    missing_vars=()
    for var in "${required_vars[@]}"; do
        if [ -z "${!var}" ]; then
            missing_vars+=("$var")
        fi
    done
    
    if [ ${#missing_vars[@]} -ne 0 ]; then
        print_error "Missing required environment variables:"
        for var in "${missing_vars[@]}"; do
            echo "  - $var"
        done
        exit 1
    fi
    
    print_success "All required environment variables are set"
}

# Stop any existing services
stop_existing_services() {
    print_status "Stopping existing services..."
    
    # Stop automation services
    npm run services:stop 2>/dev/null || true
    
    # Kill any remaining Node.js processes related to our app
    pkill -f "seller.ts" 2>/dev/null || true
    pkill -f "automation-service" 2>/dev/null || true
    pkill -f "next" 2>/dev/null || true
    
    print_success "Existing services stopped"
}

# Install dependencies
install_dependencies() {
    print_status "Installing dependencies..."
    npm ci --production=false
    print_success "Dependencies installed"
}

# Build the application
build_application() {
    print_status "Building application for production..."
    npm run build:production
    print_success "Application built successfully"
}

# Start all services
start_services() {
    print_status "Starting all services..."
    
    # Start the main Next.js application
    print_status "Starting Next.js application..."
    npm run start:production &
    NEXT_PID=$!
    
    # Wait for Next.js to be ready
    print_status "Waiting for Next.js to be ready..."
    for i in {1..30}; do
        if curl -f http://localhost:3000/api/health >/dev/null 2>&1; then
            print_success "Next.js application is ready"
            break
        fi
        if [ $i -eq 30 ]; then
            print_error "Next.js application failed to start"
            kill $NEXT_PID 2>/dev/null || true
            exit 1
        fi
        sleep 2
    done
    
    # Start automation services
    print_status "Starting automation services..."
    npm run services:start &
    SERVICES_PID=$!
    
    # Wait a moment for services to start
    sleep 5
    
    print_success "All services started successfully"
    
    # Save PIDs for cleanup
    echo $NEXT_PID > .nextjs.pid
    echo $SERVICES_PID > .services.pid
}

# Setup process monitoring
setup_monitoring() {
    print_status "Setting up process monitoring..."
    
    # Create a simple monitoring script
    cat > monitor-services.sh << 'EOF'
#!/bin/bash
while true; do
    # Check if Next.js is running
    if ! curl -f http://localhost:3000/api/health >/dev/null 2>&1; then
        echo "⚠️ Next.js application is not responding"
    fi
    
    # Check if automation services are running
    if ! pgrep -f "seller.ts" >/dev/null; then
        echo "⚠️ Seller service is not running"
    fi
    
    if ! pgrep -f "automation-service" >/dev/null; then
        echo "⚠️ Automation service is not running"
    fi
    
    # Note: Buyer service is triggered by API calls, not continuously running
    
    sleep 60  # Check every minute
done
EOF
    
    chmod +x monitor-services.sh
    
    # Start monitoring in background
    ./monitor-services.sh &
    MONITOR_PID=$!
    echo $MONITOR_PID > .monitor.pid
    
    print_success "Process monitoring started"
}

# Main deployment function
main() {
    print_status "Starting deployment process..."
    
    # Check environment
    check_env_vars
    
    # Stop existing services
    stop_existing_services
    
    # Install dependencies
    install_dependencies
    
    # Build application
    build_application
    
    # Start services
    start_services
    
    # Setup monitoring
    setup_monitoring
    
    print_success "🎉 BalancerIQ deployment completed successfully!"
    print_status "Services running:"
    echo "  - Next.js App: http://localhost:3000"
    echo "  - Seller Service: Running (listening for ACP requests)"
    echo "  - Automation Service: Running (monitoring portfolios)"
    echo "  - Buyer Service: Triggered by API calls (not continuously running)"
    echo ""
    print_status "To stop all services, run: npm run services:stop"
    print_status "To check service status, run: npm run healthcheck"
}

# Handle script interruption
cleanup() {
    print_warning "Deployment interrupted. Cleaning up..."
    stop_existing_services
    exit 1
}

# Set up signal handlers
trap cleanup SIGINT SIGTERM

# Run main function
main "$@"
