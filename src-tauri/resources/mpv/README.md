# mpv

Cinevia no reproduce por su cuenta: abre **mpv** como proceso hijo y le deja su
superficie con `--wid`.

## Qué va aquí

```
mpv/mpv.exe            reproductor
mpv/d3dcompiler_43.dll necesario para algunos filtros
mpv/fonts.conf         configuración de fuentes para subtítulos
mpv/mpv.com            consola (opcional)
```

`mpv.exe` pesa unos 116 MB y **no está en el repositorio**: pasa del límite de
100 MB por archivo de GitHub.

## Cómo conseguirlo para compilar desde el código

1. Descarga una build de Windows de <https://mpv.io/installation/> (las de
   `shinchiro` en SourceForge son las que se han probado).
2. Descomprime `mpv.exe` y `d3dcompiler_43.dll` en esta carpeta.
3. `npm run tauri build` los mete en el instalador.

Si solo quieres usar la app, no hace falta nada de esto: el instalador de la
release ya viene con mpv dentro.
