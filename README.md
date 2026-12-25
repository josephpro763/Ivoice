# Ivoice

Grabadora de voz para Windows que guarda en MP3 y tiene un modo para que la grabación suene como te oyes tú al hablar.

## Instalar

Descarga `Ivoice-Setup-….exe` desde **Releases** y ábrelo. El instalador no está firmado, así que Windows puede mostrar un aviso la primera vez.

## Modo «Como me oigo yo»

Al hablar, tu voz te llega por el aire y por el hueso del cráneo. Ivoice calcula los dos caminos y los suma:

- **Hueso:** añade voz por debajo de 1 kHz.
- **Aire:** quita agudos por encima de 2,5 kHz (la cabeza los tapa) y retrasa 0,4 ms.
- **Cuerpo:** refuerza graves por la vibración de pecho y mandíbula.

Es una aproximación. **Ajustar a mi oído** compara pares A/B para acercarla a tu caso. La toma original se conserva mientras no grabes otra, así que puedes cambiar los ajustes después de grabar.

## Actualizaciones

En **Actualizar** se indica el repositorio (`usuario/repositorio`), que debe ser público. La app busca versiones en sus Releases, las descarga y se reinicia sola, nunca durante una grabación.

Cada cambio que llega a la rama `main` publica una versión nueva con GitHub Actions.

## Desarrollo

```
npm install
npm start
npm test
npm run dist
```

`npx electron test/e2e.js <basica|extra> <voz.wav> <carpeta>` prueba la app completa con un micrófono simulado.
