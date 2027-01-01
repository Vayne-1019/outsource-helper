@echo off
cd /d "%~dp0"
py -3 -c "import sys;sys.exit(sys.version_info<(3,10))" >nul 2>nul && (start "" pyw -3 -X utf8 taskbar.py --install & exit /b)
python -c "import sys;sys.exit(sys.version_info<(3,10))" >nul 2>nul && (start "" pythonw -X utf8 taskbar.py --install & exit /b)
echo Python 3.10 or newer is required.
echo Install it from https://www.python.org/downloads/ and open this file again.
pause
