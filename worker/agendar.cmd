@echo off
rem Cria a tarefa "Xadrez - analisar partidas" no Agendador de Tarefas: roda a cada 1 minuto, sem janela.
schtasks /Create /F /SC MINUTE /MO 1 /TN "Xadrez - analisar partidas" /TR "wscript.exe \"%~dp0rodar-oculto.vbs\""
echo.
echo Pronto. Para parar: worker\desagendar.cmd
