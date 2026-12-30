# Remote Config en Flutter

[English](remote-config-flutter.md) · Español

Las apps Flutter pueden activarlo con la clave `pck_…` de la app y el entorno en `Pulso.create`. Los valores son independientes de los flags; sin la clave no se hace ninguna petición de config.

```dart
final pulso = await Pulso.create(
  publicKey: 'pk_demo',
  endpoint: 'https://pulso.example.invalid',
  configKey: 'pck_demo',
  configDefaults: {'checkout-new': false, 'welcome': 'Hola', 'max-items': 3, 'theme': {'dark': true}},
);
final enabled = pulso.getBoolean('checkout-new');
final welcome = pulso.getString('welcome');
final maxItems = pulso.getNumber('max-items');
final theme = pulso.getJson<Map>('theme');
await pulso.refreshConfig();
```

Flutter lee una instantánea aislada de `SharedPreferences` y luego la valida con `If-None-Match`. Actualiza al iniciar y al volver al primer plano; por defecto consulta cada cinco minutos. Usa `configRefreshInterval: Duration.zero` para desactivar la consulta periódica. Los getters devuelven un valor remoto compatible, luego el valor predeterminado o alternativo, y por último `false`, `''`, `0` o `null`. `close()` detiene las consultas. La API existente `flag` y `refreshFlags` no cambia.
