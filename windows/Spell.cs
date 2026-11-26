// Spell check with Windows dictionaries (ISpellChecker, Windows 8+) — the same dictionaries Edge uses, minus its quirks:
// in a long field the browser marks errors only near the caret. Called by the MDhub server (server\desktop.mjs, POST /api/spell).
//
//   MDhub.exe --spell ru,en-US
//     stdin  — words, one per line (UTF-8)
//     stdout — first line "#langs<TAB>ru,en-US" (which languages Windows has), then one line per misspelled word:
//              "word<TAB>suggestion1|suggestion2|…". A word is misspelled if none of the languages accepts it; suggestions
//              come from the language whose alphabet fits the word (Cyrillic — ru/uk/be/bg/sr, otherwise the others).
using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using IEnumString = System.Runtime.InteropServices.ComTypes.IEnumString;

static class Spell {
  static readonly Regex Cyrillic = new Regex(@"\p{IsCyrillic}");
  static readonly Regex CyrLang = new Regex(@"^(ru|uk|be|bg|sr|mk|kk)(-|$)", RegexOptions.IgnoreCase);

  public static int Run(string langs) {
    var factory = (ISpellCheckerFactory)new SpellCheckerFactoryClass();
    var checkers = new List<ISpellChecker>();
    var tags = new List<string>();
    foreach (string raw in (langs ?? "ru").Split(',')) {
      string tag = raw.Trim();
      if (tag == "") continue;
      int ok;
      factory.IsSupported(tag, out ok);
      if (ok == 0) continue;
      ISpellChecker c;
      factory.CreateSpellChecker(tag, out c);
      checkers.Add(c);
      tags.Add(tag);
    }
    var utf8 = new UTF8Encoding(false);
    var output = new StreamWriter(Console.OpenStandardOutput(), utf8);
    output.WriteLine("#langs\t" + string.Join(",", tags.ToArray()));
    if (checkers.Count == 0) { output.Flush(); return 3; }
    var input = new StreamReader(Console.OpenStandardInput(), utf8);
    string word;
    while ((word = input.ReadLine()) != null) {
      word = word.Trim();
      if (word == "") continue;
      bool good = false;
      foreach (var c in checkers) if (Correct(c, word)) { good = true; break; }
      if (good) continue;
      // suggestions come from a language with the same alphabet as the word
      bool cyr = Cyrillic.IsMatch(word);
      ISpellChecker by = null;
      for (int i = 0; i < checkers.Count && by == null; i++) if (CyrLang.IsMatch(tags[i]) == cyr) by = checkers[i];
      output.WriteLine(word + "\t" + string.Join("|", Suggest(by ?? checkers[0], word, 6).ToArray()));
    }
    output.Flush();
    return 0;
  }

  static bool Correct(ISpellChecker c, string word) {
    IEnumSpellingError errors;
    c.Check(word, out errors);
    ISpellingError e;
    bool ok = errors.Next(out e) != 0; // S_FALSE (1) — no errors
    if (e != null) Marshal.ReleaseComObject(e);
    Marshal.ReleaseComObject(errors);
    return ok;
  }

  static List<string> Suggest(ISpellChecker c, string word, int max) {
    var list = new List<string>();
    IEnumString found;
    c.Suggest(word, out found);
    if (found == null) return list;
    var one = new string[1];
    while (list.Count < max && found.Next(1, one, IntPtr.Zero) == 0) if (one[0] != null && one[0] != word) list.Add(one[0].Replace("|", "").Replace("\t", ""));
    Marshal.ReleaseComObject(found);
    return list;
  }

  // ---------- COM: spellcheck.h ----------
  [ComImport, Guid("7AB36653-1796-484B-BDFA-E74F1DB7C1DC")] class SpellCheckerFactoryClass { }

  [ComImport, Guid("8E018A9D-2415-4677-BF08-794EA61F94BB"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface ISpellCheckerFactory {
    void get_SupportedLanguages(out IEnumString value);
    void IsSupported([MarshalAs(UnmanagedType.LPWStr)] string languageTag, out int value);
    void CreateSpellChecker([MarshalAs(UnmanagedType.LPWStr)] string languageTag, out ISpellChecker value);
  }

  [ComImport, Guid("B6FD0B71-E2BC-4653-8D05-F197E412770B"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface ISpellChecker {
    void get_LanguageTag(out IntPtr value);
    void Check([MarshalAs(UnmanagedType.LPWStr)] string text, out IEnumSpellingError value);
    void Suggest([MarshalAs(UnmanagedType.LPWStr)] string word, out IEnumString value);
    // then Add, Ignore, AutoCorrect, GetOptionValue, …: not needed, and declaring them is optional (vtable calls go in order)
  }

  [ComImport, Guid("803E3BD4-2828-4410-8290-418D1D73C762"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IEnumSpellingError {
    [PreserveSig] int Next(out ISpellingError value);
  }

  [ComImport, Guid("B7C82D61-FBE8-4B47-9B27-6C0D2E0DE0A3"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface ISpellingError {
    void get_StartIndex(out uint value);
    void get_Length(out uint value);
  }
}
