@echo off
rem Agenda o servidor para subir sozinho: a tarefa roda a cada minuto e, se o servidor
rem já estiver no ar, sai na hora. Na prática: sobe ao ligar o PC e volta se cair.
schtasks /Delete /F /TN "Xadrez - analisar partidas" >nul 2>&1
schtasks /Create /F /SC MINUTE /MO 1 /TN "Xadrez - servidor" /TR "wscript.exe \"%~dp0rodar-oculto.vbs\""
if %errorlevel%==0 (echo Pronto. Abra http://localhost:8765) else (echo Nao consegui criar a tarefa.)
