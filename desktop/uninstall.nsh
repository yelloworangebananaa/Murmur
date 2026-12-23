; The app registers murmur:// links when it runs (main.ts); take that away with it.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegKey HKCU "Software\Classes\murmur"
  ${endIf}
!macroend
