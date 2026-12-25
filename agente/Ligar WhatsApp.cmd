@echo off
rem Liga o agente do WhatsApp do Profit First. Na primeira vez faz o pareamento.
title Profit First - WhatsApp
node --disable-warning=ExperimentalWarning "%~dp0whats.mjs" ligar
echo.
pause
