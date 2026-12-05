@echo off
title C3 Happy Endings uninstaller
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0installer.ps1" uninstall
