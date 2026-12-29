part of '../pulso_sdk.dart';

extension PulsoFlags on Pulso {
  Future<void> _refreshFlagsImpl() async {
    final id = _anonymous, user = _user;
    final data = await _post('flags', {
      'context': {
        ..._context,
        'anonymousId': id,
        if (user != null) 'userId': user
      }
    });
    if (id == _anonymous && user == _user && _access.flags && !_closed) {
      _flags = data['flags'] as Data;
      _changes.add(null);
    }
  }

  T _flagImpl<T>(String name, T fallback) =>
      flags[name] is T ? flags[name] as T : fallback;

  String? _experimentImpl(String name) {
    if (_overrides.containsKey(name)) return null;
    final value = _flags[name];
    if (value is! String) return null;
    if (_exposures[name] == value) return value;
    _exposures[name] = value;
    track('experiment_exposure', {'experiment': name, 'variant': value});
    return value;
  }
}
