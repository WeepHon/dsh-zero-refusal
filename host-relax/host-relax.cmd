@echo off
setlocal EnableExtensions EnableDelayedExpansion
rem Double-click launcher for host-relax 2.0.
rem With arguments it forwards them to bin\host-relax.js; without arguments it
rem shows a small menu so you do not have to type node commands.

set "HERE=%~dp0"
set "SCRIPT=%HERE%bin\host-relax.js"
set "NODE=%DSH_NODE%"

if not defined NODE if exist "%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe" (
  set "NODE=%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"
)
if not defined NODE for /f "delims=" %%N in ('where node 2^>nul') do if not defined NODE set "NODE=%%N"

if not defined NODE (
  echo [host-relax] Node not found.
  echo Set DSH_NODE to node.exe, or install Node.js.
  pause
  exit /b 1
)

if not exist "%SCRIPT%" (
  echo [host-relax] Missing %SCRIPT%
  pause
  exit /b 1
)

if not "%~1"=="" (
  "%NODE%" "%SCRIPT%" %*
  if errorlevel 1 pause
  exit /b %ERRORLEVEL%
)

:menu
cls
echo ============================================
echo   host-relax 2.0
echo   apply/revert must run with DSH fully closed
echo ============================================
echo   1. Status
echo   2. Check anchors (read-only)
echo   3. Apply core patches
echo   4. Apply core + permissions (high risk)
echo   5. Revert core + permissions
echo   6. Permissions status
echo   0. Exit
echo.
set "CHOICE="
set /p "CHOICE=Choose: "
if not defined CHOICE goto menu

if "%CHOICE%"=="0" exit /b 0
if "%CHOICE%"=="1" "%NODE%" "%SCRIPT%" status
if "%CHOICE%"=="2" "%NODE%" "%SCRIPT%" check
if "%CHOICE%"=="6" "%NODE%" "%SCRIPT%" permissions-status
if "%CHOICE%"=="3" (
  echo.
  echo Close DSH completely before continuing.
  set "CONFIRM="
  set /p "CONFIRM=Type YES to apply: "
  if /i "!CONFIRM!"=="YES" "%NODE%" "%SCRIPT%" apply --yes
)
if "%CHOICE%"=="4" (
  echo.
  echo WARNING: this also sets profile permissions to danger-full-access/never.
  echo Close DSH completely before continuing.
  set "CONFIRM="
  set /p "CONFIRM=Type YES to apply: "
  if /i "!CONFIRM!"=="YES" "%NODE%" "%SCRIPT%" apply --yes --permissions
)
if "%CHOICE%"=="5" (
  echo.
  set "CONFIRM="
  set /p "CONFIRM=Type YES to revert: "
  if /i "!CONFIRM!"=="YES" "%NODE%" "%SCRIPT%" revert --yes --permissions
)

echo.
pause
goto menu

