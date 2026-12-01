; La 1.6.8 se cortaba al actualizar con inplaize abierto. El instalador
; completo corre en silencio (/S) y, si no detecta el proceso por la ruta de
; instalación, no lo cierra: el desinstalador no puede borrar los archivos y
; aborta. taskkill corre aunque la ruta no coincida. Si la app no está abierta,
; taskkill sale con error y se sigue.
!macro customInit
  ExecWait '"$SYSDIR\taskkill.exe" /F /T /IM "${APP_EXECUTABLE_FILENAME}"' $0
  Sleep 1500
!macroend
