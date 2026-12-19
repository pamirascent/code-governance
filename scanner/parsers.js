import { createRequire } from "node:module";
import { parse, registerDynamicLanguage } from "@ast-grep/napi";
import java from "@ast-grep/lang-java";
import kotlin from "@ast-grep/lang-kotlin";
import python from "@ast-grep/lang-python";
import bash from "@ast-grep/lang-bash";
import go from "@ast-grep/lang-go";
import csharp from "@ast-grep/lang-csharp";
import rust from "@ast-grep/lang-rust";
import swift from "@ast-grep/lang-swift";
import dart from "@ast-grep/lang-dart";

export const grammars = {
  java,
  kotlin,
  python,
  bash,
  go,
  csharp,
  rust,
  swift,
  dart,
};
export { parse, registerDynamicLanguage };
export const packageInfo = createRequire(import.meta.url);
