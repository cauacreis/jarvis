using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Text;
using System.Text.RegularExpressions;
using System.Xml;

/// <summary>
/// O texto de Word, Excel, PowerPoint e LibreOffice. Por dentro, cada um é um zip com XML, e
/// lê-los assim funciona em qualquer Windows, com ou sem o Office instalado.
/// </summary>
static class Office {
  public static bool Knows(string path) {
    return Regex.IsMatch(path, @"\.(doc|dot|xls|ppt)[xm]$|\.od[tsp]$", RegexOptions.IgnoreCase);
  }

  public static string Read(string path, int max) {
    try {
      using (var file = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
      using (var zip = new ZipArchive(file, ZipArchiveMode.Read)) {
        var text = new StringBuilder();
        var kind = Path.GetExtension(path).ToLowerInvariant();
        if (kind.StartsWith(".xls")) Sheets(zip, text, max);
        else if (kind.StartsWith(".ppt")) {
          for (var i = 1; zip.GetEntry("ppt/slides/slide" + i + ".xml") != null && text.Length < max; i++) {
            text.Append("Slide " + i + "\n");
            Paragraphs(zip.GetEntry("ppt/slides/slide" + i + ".xml"), text, max, true);
            text.Append('\n');
          }
        } else if (kind.StartsWith(".od")) Paragraphs(zip.GetEntry("content.xml"), text, max, false);
        else Paragraphs(zip.GetEntry("word/document.xml"), text, max, true);
        return text.ToString();
      }
    } catch (InvalidDataException) {
      // Com senha, o Office guarda o arquivo em outro formato.
      throw new Hands.Refusal("Não consegui ler esse arquivo. Ele pode ter senha ou estar com defeito.");
    } catch (XmlException) {
      throw new Hands.Refusal("Não consegui ler esse arquivo. Ele pode estar com defeito.");
    }
  }

  static XmlReader Open(ZipArchiveEntry entry) {
    if (entry == null) throw new InvalidDataException();
    return XmlReader.Create(entry.Open(), new XmlReaderSettings { DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null, CloseInput = true });
  }

  /// <summary>Um parágrafo por linha. No Office, só o que está em "t" é texto de verdade.</summary>
  static void Paragraphs(ZipArchiveEntry entry, StringBuilder text, int max, bool onlyT) {
    using (var xml = Open(entry)) {
      var inside = false;
      while (text.Length < max && xml.Read()) {
        if (xml.NodeType == XmlNodeType.Element) {
          if (xml.LocalName == "t") inside = !xml.IsEmptyElement;
          else if (xml.LocalName == "tab") text.Append('\t');
          else if (xml.LocalName == "br" || xml.LocalName == "line-break") text.Append('\n');
        } else if (xml.NodeType == XmlNodeType.EndElement) {
          if (xml.LocalName == "t") inside = false;
          else if (xml.LocalName == "p" || xml.LocalName == "h") text.Append('\n');
        } else if ((inside || !onlyT) && (xml.NodeType == XmlNodeType.Text || xml.NodeType == XmlNodeType.SignificantWhitespace)) {
          text.Append(xml.Value);
        }
      }
    }
  }

  /// <summary>Uma linha da planilha por linha, com as células separadas por "|".</summary>
  static void Sheets(ZipArchive zip, StringBuilder text, int max) {
    var shared = Shared(zip.GetEntry("xl/sharedStrings.xml"));
    var files = new Dictionary<string, string>();
    using (var xml = Open(zip.GetEntry("xl/_rels/workbook.xml.rels")))
      while (xml.Read()) if (xml.NodeType == XmlNodeType.Element && xml.LocalName == "Relationship") files[xml.GetAttribute("Id")] = xml.GetAttribute("Target");
    var sheets = new List<KeyValuePair<string, string>>();
    using (var xml = Open(zip.GetEntry("xl/workbook.xml")))
      while (xml.Read()) {
        if (xml.NodeType != XmlNodeType.Element || xml.LocalName != "sheet") continue;
        string file;
        var id = xml.GetAttribute("id", "http://schemas.openxmlformats.org/officeDocument/2006/relationships");
        if (id != null && files.TryGetValue(id, out file)) sheets.Add(new KeyValuePair<string, string>(xml.GetAttribute("name"), file));
      }
    foreach (var sheet in sheets) {
      if (text.Length >= max) return;
      var entry = zip.GetEntry(sheet.Value.StartsWith("/") ? sheet.Value.Substring(1) : "xl/" + sheet.Value);
      if (entry == null) continue;
      text.Append("Planilha " + sheet.Key + "\n");
      Rows(entry, shared, text, max);
      text.Append('\n');
    }
  }

  static List<string> Shared(ZipArchiveEntry entry) {
    var list = new List<string>();
    if (entry == null) return list;
    using (var xml = Open(entry)) {
      var item = new StringBuilder();
      while (xml.Read()) {
        if (xml.NodeType == XmlNodeType.Element && xml.LocalName == "si") {
          item.Clear();
          if (xml.IsEmptyElement) list.Add("");
        } else if (xml.NodeType == XmlNodeType.EndElement && xml.LocalName == "si") list.Add(item.ToString());
        else if (xml.NodeType == XmlNodeType.Text || xml.NodeType == XmlNodeType.SignificantWhitespace) item.Append(xml.Value);
      }
    }
    return list;
  }

  static void Rows(ZipArchiveEntry entry, List<string> shared, StringBuilder text, int max) {
    using (var xml = Open(entry)) {
      var row = new List<string>();
      var value = new StringBuilder();
      var kind = "";
      var inside = false;
      while (text.Length < max && xml.Read()) {
        if (xml.NodeType == XmlNodeType.Element) {
          if (xml.LocalName == "row") row.Clear();
          else if (xml.LocalName == "c") {
            kind = xml.GetAttribute("t") ?? "";
            value.Clear();
          } else if (xml.LocalName == "v" || xml.LocalName == "t") inside = !xml.IsEmptyElement;
        } else if (xml.NodeType == XmlNodeType.EndElement) {
          if (xml.LocalName == "v" || xml.LocalName == "t") inside = false;
          else if (xml.LocalName == "c") {
            int at;
            var cell = value.ToString();
            if (kind == "s" && int.TryParse(cell, out at) && at < shared.Count) cell = shared[at];
            if (cell.Trim().Length > 0) row.Add(cell.Trim());
          } else if (xml.LocalName == "row" && row.Count > 0) text.Append(string.Join(" | ", row.ToArray()) + "\n");
        } else if (inside && (xml.NodeType == XmlNodeType.Text || xml.NodeType == XmlNodeType.SignificantWhitespace)) value.Append(xml.Value);
      }
    }
  }
}
