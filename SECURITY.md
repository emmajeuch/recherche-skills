# Security

This mod reads files (skill and agent descriptions, and the catalogues you point it to), your draft and the current conversation. It writes text into your own prompt box. It runs no program and writes no file.

It calls a model in two cases, through your own Claude Code session and nowhere else:

- **Recommendations:** when you pause while typing, Haiku receives your draft, up to ten recent messages (600 characters each) and the list of your skills and agents. Turn it off with the `recommandations` setting.
- **Compacter:** only when you click it, or choose it in the cold cache question.

The recommendation can only name entries of your own list, and nothing is written until you click.

To report a problem, open an issue on this repository. Please do not put keys, tokens or personal data in the issue.
