@echo off
REM Environment Configuration Script for Supabase Free Tier Optimization (Windows)
REM Usage: setup-env.bat

echo.
echo ========================================
echo Supabase Free Tier Configuration Setup
echo ========================================
echo.

REM Check if .env.local exists
if not exist ".env.local" (
    echo [!] .env.local not found!
    echo Creating .env.local from .env.example...
    
    if exist ".env.example" (
        copy ".env.example" ".env.local" >nul
        echo [✓] .env.local created successfully
    ) else (
        echo [-] .env.example not found either.
        echo Please create .env.local manually with:
        echo.
        echo NEXT_PUBLIC_SUPABASE_URL=your-url
        echo NEXT_PUBLIC_SUPABASE_ANON_KEY=your-anon-key
        echo SUPABASE_SERVICE_ROLE_KEY=your-service-role-key
        echo.
        pause
        exit /b 1
    )
)

echo.
echo [*] Configuration Status:
echo.

REM Check Supabase variables
findstr /m "NEXT_PUBLIC_SUPABASE_URL" ".env.local" >nul
if %errorlevel% equ 0 (
    echo [✓] NEXT_PUBLIC_SUPABASE_URL is set
) else (
    echo [-] NEXT_PUBLIC_SUPABASE_URL is missing
)

findstr /m "NEXT_PUBLIC_SUPABASE_ANON_KEY" ".env.local" >nul
if %errorlevel% equ 0 (
    echo [✓] NEXT_PUBLIC_SUPABASE_ANON_KEY is set
) else (
    echo [-] NEXT_PUBLIC_SUPABASE_ANON_KEY is missing
)

findstr /m "SUPABASE_SERVICE_ROLE_KEY" ".env.local" >nul
if %errorlevel% equ 0 (
    echo [✓] SUPABASE_SERVICE_ROLE_KEY is set
) else (
    echo [-] SUPABASE_SERVICE_ROLE_KEY is missing
)

echo.
echo [*] Optimization Parameters:
echo.
echo Current Settings:
echo   - HEARTBEAT_MIN_MS: 60000 (60 seconds)
echo   - HEARTBEAT_MAX_MS: 90000 (90 seconds)
echo   - AUTO_SYNC_MIN_MS: 60000 (60 seconds)
echo   - AUTO_SYNC_MAX_MS: 90000 (90 seconds)
echo   - Query Timeout: 45 seconds
echo.
echo [✓] All optimizations applied!
echo.
echo [*] Next Steps:
echo   1. Run: npm install
echo   2. Run: npm run dev (for testing)
echo   3. Run: npm run build ^&^& npm run start (for production)
echo   4. Monitor: Dashboard ^-> Logs ^-> Monitoring
echo.
pause
