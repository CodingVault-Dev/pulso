# Flutter Remote Config

English · [Español](remote-config-flutter.es.md)

Flutter apps can opt in by passing the app/environment `pck_…` key to `Pulso.create`. Values stay independent of feature flags; apps without the key make no config request.

```dart
final pulso = await Pulso.create(
  publicKey: 'pk_demo',
  endpoint: 'https://pulso.example.invalid',
  configKey: 'pck_demo',
  configDefaults: {'checkout-new': false, 'welcome': 'Hello', 'max-items': 3, 'theme': {'dark': true}},
);
final enabled = pulso.getBoolean('checkout-new');
final welcome = pulso.getString('welcome');
final maxItems = pulso.getNumber('max-items');
final theme = pulso.getJson<Map>('theme');
await pulso.refreshConfig();
```

Flutter reads a scoped snapshot from `SharedPreferences`, then revalidates with `If-None-Match`. It refreshes on launch and foreground resume, and polls every five minutes by default; set `configRefreshInterval: Duration.zero` to disable polling. Getters return a matching server value, then the local default or fallback, then `false`, `''`, `0` or `null`. Calling `close()` stops polling. The existing `flag` and `refreshFlags` API is unchanged.
