# Scanner policy

Pin a commit of this repository and resolve the following paths from its checkout root.

| File                                                           | Use                                                             |
| -------------------------------------------------------------- | --------------------------------------------------------------- |
| [Default gate](../gates/default.json)                          | Load the JSON policy when evaluating scanner results.           |
| [Semgrep requirements](../scanners/semgrep-requirements.txt)   | Install the Semgrep Python environment with hash verification.  |
| [yamllint requirements](../scanners/yamllint-requirements.txt) | Install the yamllint Python environment with hash verification. |

Use a separate Python environment for each tool and pass the corresponding requirements file to
`python -m pip install --require-hashes -r`. These files are available in the repository checkout.
The governance npm package has a separate file allowlist.

The three files preserve the paths and bytes of the [public scanner source revision](https://github.com/noisegatemusicstudio/code-quality/tree/4a699436c7e5ff1fc192fcf8817e135abb938961).
