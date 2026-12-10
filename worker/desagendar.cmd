@echo off
rem Remove a tarefa do Agendador de Tarefas.
schtasks /Delete /F /TN "Xadrez - analisar partidas"
