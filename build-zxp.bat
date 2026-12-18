@echo off
rem Build and verify CyberSuit.zxp with Adobe's ZXPSignCmd.
rem This script never substitutes ZIP/OpenSSL signing for Adobe ZXP signing.
setlocal EnableExtensions DisableDelayedExpansion
cd /d "%~dp0"
if errorlevel 1 exit /b 1
set "ROOT=%CD%"
set "DIST=%CYBER_SUIT_DIST_DIR%"
if not defined DIST set "DIST=%ROOT%\dist"
if not exist "%DIST%" mkdir "%DIST%"
if errorlevel 1 exit /b 1
for %%I in ("%DIST%") do set "DIST=%%~fI"
set "WORK=%DIST%\.cybersuit-build"
set "STAGE=%WORK%\package"
set "CANDIDATE=%WORK%\CyberSuit.zxp"
set "OUTPUT=%DIST%\CyberSuit.zxp"
set "CERT_DIR=%CYBER_SUIT_CERT_DIR%"
if not defined CERT_DIR set "CERT_DIR=%ROOT%\.certs"
set "CERT_FILE=%CYBER_SUIT_CERT_FILE%"
if not defined CERT_FILE set "CERT_FILE=%CERT_DIR%\CyberSuit.p12"
set "PASS_FILE=%CYBER_SUIT_PASS_FILE%"
if not defined PASS_FILE set "PASS_FILE=%CERT_DIR%\CyberSuit.pass"
set "CERT_PASSWORD=%CYBER_SUIT_CERT_PASSWORD%"
set "CERT_COUNTRY=%CYBER_SUIT_CERT_COUNTRY%"
if not defined CERT_COUNTRY set "CERT_COUNTRY=US"
set "CERT_STATE=%CYBER_SUIT_CERT_STATE%"
if not defined CERT_STATE set "CERT_STATE=California"
set "CERT_ORG=%CYBER_SUIT_CERT_ORG%"
if not defined CERT_ORG set "CERT_ORG=CyberSuit"
set "CERT_CN=%CYBER_SUIT_CERT_CN%"
if not defined CERT_CN set "CERT_CN=CyberSuit Local Development"
set "CERT_DAYS=%CYBER_SUIT_CERT_VALIDITY_DAYS%"
if not defined CERT_DAYS set "CERT_DAYS=3650"
set "PASSWORD_GENERATED=0"
set "SIGNER=%ZXPSIGNCMD%"
set "ERROR=Build did not complete."
if exist "%OUTPUT%" del /q "%OUTPUT%"
if exist "%WORK%" rmdir /s /q "%WORK%"

rem Locate Adobe's signer through an explicit path, PATH, or common locations.
if defined SIGNER goto signer_selected
for /f "delims=" %%I in ('where ZXPSignCmd.exe 2^>nul') do set "SIGNER=%%I"
if not defined SIGNER for /f "delims=" %%I in ('where ZXPSignCmd-64bit.exe 2^>nul') do set "SIGNER=%%I"
if not defined SIGNER for %%I in (
  "%ROOT%\tools\ZXPSignCmd.exe"
  "%ROOT%\tools\ZXPSignCmd-64bit.exe"
  "%ProgramFiles%\Adobe\Adobe CEP\ZXPSignCmd.exe"
  "%ProgramFiles(x86)%\Adobe\Adobe CEP\ZXPSignCmd.exe"
  "%LOCALAPPDATA%\Adobe\CEP\ZXPSignCmd.exe"
  "%USERPROFILE%\Downloads\ZXPSignCmd.exe"
  "%USERPROFILE%\Downloads\ZXPSignCmd-64bit.exe"
) do if exist "%%~fI" set "SIGNER=%%~fI"
:signer_selected
if not defined SIGNER (
  set "ERROR=Adobe ZXPSignCmd was not found. Install Adobe-CEP/CEP-Resources 4.1.3 and set ZXPSIGNCMD to its full path. No unsigned ZIP was renamed."
  goto fail
)
if not exist "%SIGNER%" (
  set "ERROR=ZXPSIGNCMD must point to Adobe ZXPSignCmd.exe: %SIGNER%"
  goto fail
)

if not exist "%CERT_DIR%" mkdir "%CERT_DIR%"
if errorlevel 1 (
  set "ERROR=Could not create certificate directory: %CERT_DIR%"
  goto fail
)
if not defined CERT_PASSWORD if exist "%PASS_FILE%" set /p CERT_PASSWORD=<"%PASS_FILE%"
if exist "%CERT_FILE%" goto certificate_exists
if not defined CERT_PASSWORD call :generate_password
if not defined CERT_PASSWORD (
  set "ERROR=Could not generate a certificate password with PowerShell. Set CYBER_SUIT_CERT_PASSWORD and retry."
  goto fail
)
if "%PASSWORD_GENERATED%"=="1" if not exist "%PASS_FILE%" call :write_password
echo Creating a self-signed CyberSuit certificate (local development identity).
call :create_certificate
if errorlevel 1 (
  set "ERROR=ZXPSignCmd could not create the self-signed certificate. Check fields, password, and output path."
  goto fail
)
if not exist "%CERT_FILE%" (
  set "ERROR=ZXPSignCmd reported success but did not create %CERT_FILE%"
  goto fail
)
goto certificate_ready

:certificate_exists
for %%Z in ("%CERT_FILE%") do if %%~zZ==0 (
  set "ERROR=The certificate file is empty: %CERT_FILE%"
  goto fail
)
if not defined CERT_PASSWORD (
  set "ERROR=The certificate exists but no password was supplied. Set CYBER_SUIT_CERT_PASSWORD or provide %PASS_FILE%"
  goto fail
)
echo Reusing certificate: %CERT_FILE%
:certificate_ready

rem Explicit runtime allowlist; tests, .debug, certificates and tools are excluded.
mkdir "%STAGE%\CSXS" "%STAGE%\css" "%STAGE%\js" "%STAGE%\jsx"
if errorlevel 1 (
  set "ERROR=Could not create a clean staging directory."
  goto fail
)
set "STAGE_OK=1"
for %%F in (
  "CSXS\manifest.xml"
  "index.html"
  "css\style.css"
  "js\CSInterface.js"
  "js\ai.js"
  "js\ffmpeg.js"
  "js\ease.js"
  "js\main.js"
  "jsx\hostscript.jsx"
  "README.md"
) do (
  if not exist "%ROOT%\%%~F" set "STAGE_OK=0"
  if exist "%ROOT%\%%~F" copy /y "%ROOT%\%%~F" "%STAGE%\%%~F" >nul
  if errorlevel 1 set "STAGE_OK=0"
)
if not "%STAGE_OK%"=="1" (
  set "ERROR=A required runtime file could not be staged. Only the explicit allowlist is packaged."
  goto fail
)
for /f %%N in ('dir /a-d /b /s "%STAGE%" ^| find /c /v ""') do if not "%%N"=="10" (
  set "ERROR=The staging allowlist count changed unexpectedly."
  goto fail
)

set "TSA_LIST=%CYBER_SUIT_TSA_SERVERS%"
if not defined TSA_LIST set "TSA_LIST=http://timestamp.digicert.com http://timestamp.comodoca.com/rfc3161 http://time.certum.pl/"
set "SIGNED=0"
rem Candidate existence is runtime state; percent-expanded loop variables are not.
for %%T in (%TSA_LIST%) do if not exist "%CANDIDATE%" call :sign_with_tsa "%%T"
if "%SIGNED%"=="1" goto signed
if /i not "%CYBER_SUIT_ALLOW_UNTIMESTAMPED%"=="1" (
  set "ERROR=All timestamp servers failed. Check network/TSA availability. Untimestamped signing requires explicit CYBER_SUIT_ALLOW_UNTIMESTAMPED=1."
  goto fail
)
echo WARNING: signing without a trusted timestamp; certificate expiry can invalidate this ZXP. 1>&2
call :sign_without_timestamp
if errorlevel 1 (
  set "ERROR=Untimestamped signing also failed."
  goto fail
)
:signed
move /y "%CANDIDATE%" "%OUTPUT%" >nul
if errorlevel 1 (
  set "ERROR=Could not move the signed candidate into dist."
  goto fail
)
"%SIGNER%" -verify "%OUTPUT%" -certinfo -skipOnlineRevocationChecks
if errorlevel 1 (
  if exist "%OUTPUT%" del /q "%OUTPUT%"
  set "ERROR=ZXPSignCmd verification failed. The unverified package was deleted."
  goto fail
)
if not exist "%OUTPUT%" (
  set "ERROR=Verification returned without a readable output package."
  goto fail
)
echo SUCCESS: Adobe-signed and ZXPSignCmd-verified package: %OUTPUT%
echo Self-signed certificates are not automatically OS-trusted; installers may show a trust warning.
endlocal & exit /b 0

:fail
if exist "%OUTPUT%" del /q "%OUTPUT%"
if exist "%WORK%" rmdir /s /q "%WORK%"
echo CyberSuit build failed: %ERROR% 1>&2
endlocal & exit /b 1

:generate_password
for /f "delims=" %%P in ('powershell -NoProfile -Command "[Guid]::NewGuid().ToString() + [Guid]::NewGuid().ToString()"') do set "CERT_PASSWORD=%%P"
if defined CERT_PASSWORD set "PASSWORD_GENERATED=1"
exit /b 0

:write_password
rem This routine is called only for the generated GUID-based password.
>"%PASS_FILE%" echo %CERT_PASSWORD%
icacls "%PASS_FILE%" /inheritance:r /grant:r "%USERDOMAIN%\%USERNAME%:F" >nul 2>nul
exit /b 0

:create_certificate
"%SIGNER%" -selfSignedCert "%CERT_COUNTRY%" "%CERT_STATE%" "%CERT_ORG%" "%CERT_CN%" "%CERT_PASSWORD%" "%CERT_FILE%" -validityDays "%CERT_DAYS%"
exit /b %ERRORLEVEL%

:sign_with_tsa
if exist "%CANDIDATE%" del /q "%CANDIDATE%"
echo Signing with timestamp server: %~1
"%SIGNER%" -sign "%STAGE%" "%CANDIDATE%" "%CERT_FILE%" "%CERT_PASSWORD%" -tsa "%~1"
if errorlevel 1 (
  if exist "%CANDIDATE%" del /q "%CANDIDATE%"
  exit /b 1
)
if not exist "%CANDIDATE%" exit /b 1
for %%Z in ("%CANDIDATE%") do if %%~zZ==0 del /q "%CANDIDATE%"
if not exist "%CANDIDATE%" exit /b 1
set "SIGNED=1"
exit /b 0

:sign_without_timestamp
"%SIGNER%" -sign "%STAGE%" "%CANDIDATE%" "%CERT_FILE%" "%CERT_PASSWORD%"
if errorlevel 1 exit /b 1
if not exist "%CANDIDATE%" exit /b 1
for %%Z in ("%CANDIDATE%") do if %%~zZ==0 del /q "%CANDIDATE%"
if not exist "%CANDIDATE%" exit /b 1
set "SIGNED=1"
exit /b 0
