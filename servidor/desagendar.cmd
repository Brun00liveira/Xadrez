@echo off
rem Tira o servidor do agendamento (o que estiver rodando continua até reiniciar o PC ou fechar o node).
schtasks /Delete /F /TN "Xadrez - servidor"
