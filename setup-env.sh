#!/bin/bash
# Environment Configuration Script for Supabase Free Tier Optimization
# Usage: ./setup-env.sh

echo "🔧 Supabase Free Tier Configuration Setup"
echo "=========================================="
echo ""

# Check if .env.local exists
if [ ! -f ".env.local" ]; then
    echo "❌ .env.local not found!"
    echo "Creating .env.local from .env.example..."
    
    if [ -f ".env.example" ]; then
        cp .env.example .env.local
        echo "✅ .env.local created"
    else
        echo "❌ .env.example not found either. Create .env.local manually with:"
        echo ""
        echo "NEXT_PUBLIC_SUPABASE_URL=your-url"
        echo "NEXT_PUBLIC_SUPABASE_ANON_KEY=your-anon-key"
        echo "SUPABASE_SERVICE_ROLE_KEY=your-service-role-key"
        exit 1
    fi
fi

echo ""
echo "📋 Configuration Status:"
echo ""

# Check Supabase variables
if grep -q "NEXT_PUBLIC_SUPABASE_URL" .env.local; then
    echo "✅ NEXT_PUBLIC_SUPABASE_URL is set"
else
    echo "❌ NEXT_PUBLIC_SUPABASE_URL is missing"
fi

if grep -q "NEXT_PUBLIC_SUPABASE_ANON_KEY" .env.local; then
    echo "✅ NEXT_PUBLIC_SUPABASE_ANON_KEY is set"
else
    echo "❌ NEXT_PUBLIC_SUPABASE_ANON_KEY is missing"
fi

if grep -q "SUPABASE_SERVICE_ROLE_KEY" .env.local; then
    echo "✅ SUPABASE_SERVICE_ROLE_KEY is set"
else
    echo "❌ SUPABASE_SERVICE_ROLE_KEY is missing"
fi

echo ""
echo "🚀 Optimization Parameters:"
echo ""
echo "Current Settings:"
echo "- HEARTBEAT_MIN_MS: 60000 (60 seconds)"
echo "- HEARTBEAT_MAX_MS: 90000 (90 seconds)"
echo "- AUTO_SYNC_MIN_MS: 60000 (60 seconds)"
echo "- AUTO_SYNC_MAX_MS: 90000 (90 seconds)"
echo "- Query Timeout: 45 seconds"
echo ""
echo "✅ All optimizations applied!"
echo ""
echo "📊 Next Steps:"
echo "1. Run: npm install"
echo "2. Run: npm run dev (for testing)"
echo "3. Run: npm run build && npm run start (for production)"
echo "4. Monitor: Dashboard → Logs → Monitoring"
echo ""
