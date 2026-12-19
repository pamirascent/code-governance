import java from "@ast-grep/lang-java";
import kotlin from "@ast-grep/lang-kotlin";
import python from "@ast-grep/lang-python";
import bash from "@ast-grep/lang-bash";
import go from "@ast-grep/lang-go";
import csharp from "@ast-grep/lang-csharp";
import rust from "@ast-grep/lang-rust";
import swift from "@ast-grep/lang-swift";
import dart from "@ast-grep/lang-dart";

export declare const grammars: {
  java: typeof java;
  kotlin: typeof kotlin;
  python: typeof python;
  bash: typeof bash;
  go: typeof go;
  csharp: typeof csharp;
  rust: typeof rust;
  swift: typeof swift;
  dart: typeof dart;
};
export { parse, registerDynamicLanguage, type SgNode } from "@ast-grep/napi";
export declare const packageInfo: NodeJS.Require;
