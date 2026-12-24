using System;
using System.Collections.Generic;
using System.Globalization;
using System.Web.Script.Serialization;

/// <summary>JSON sem dependência de fora: objetos viram dicionários.</summary>
static class Json {
  static JavaScriptSerializer Make() {
    return new JavaScriptSerializer { MaxJsonLength = int.MaxValue, RecursionLimit = 64 };
  }

  public static Dictionary<string, object> Parse(string text) {
    try {
      return Make().DeserializeObject(text) as Dictionary<string, object>;
    } catch (ArgumentException) {
      return null;
    } catch (InvalidOperationException) {
      return null;
    }
  }

  public static string Write(object value) {
    return Make().Serialize(value);
  }

  /// <summary>Monta um objeto a partir de pares: Object("type", "ola", "versao", 1).</summary>
  public static Dictionary<string, object> Object(params object[] pairs) {
    var o = new Dictionary<string, object>();
    for (var i = 0; i + 1 < pairs.Length; i += 2) o[(string)pairs[i]] = pairs[i + 1];
    return o;
  }

  static object Get(IDictionary<string, object> o, string key) {
    object value;
    return o != null && o.TryGetValue(key, out value) ? value : null;
  }

  public static string Text(IDictionary<string, object> o, string key, string fallback = "") {
    return Get(o, key) as string ?? fallback;
  }

  public static bool Bool(IDictionary<string, object> o, string key, bool fallback = false) {
    var value = Get(o, key);
    return value is bool ? (bool)value : fallback;
  }

  public static double? Number(IDictionary<string, object> o, string key) {
    var value = Get(o, key);
    if (value is int || value is long || value is decimal || value is double) return Convert.ToDouble(value, CultureInfo.InvariantCulture);
    return null;
  }

  public static int Int(IDictionary<string, object> o, string key, int fallback = 0) {
    var value = Number(o, key);
    return value.HasValue ? (int)Math.Round(value.Value) : fallback;
  }

  public static Dictionary<string, object> Child(IDictionary<string, object> o, string key) {
    return Get(o, key) as Dictionary<string, object>;
  }

  public static List<Dictionary<string, object>> Children(IDictionary<string, object> o, string key) {
    var list = new List<Dictionary<string, object>>();
    var items = Get(o, key) as object[];
    if (items == null) return list;
    foreach (var item in items) if (item is Dictionary<string, object>) list.Add((Dictionary<string, object>)item);
    return list;
  }

  public static List<string> Texts(IDictionary<string, object> o, string key) {
    var list = new List<string>();
    var items = Get(o, key) as object[];
    if (items == null) return list;
    foreach (var item in items) if (item is string) list.Add((string)item);
    return list;
  }
}
