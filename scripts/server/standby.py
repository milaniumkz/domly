"""Route requests to a healthy local copy during Docker's port handover."""
import json
import subprocess
import sys
from urllib.request import urlopen


def reroute(node):
    changed = 0
    if isinstance(node, dict):
        if node.get('handler') == 'reverse_proxy':
            for upstream in node.get('upstreams', []):
                if upstream.get('dial') == '127.0.0.1:8080':
                    upstream['dial'] = '127.0.0.1:18081'
                    changed += 1
        for child in node.values():
            changed += reroute(child)
    elif isinstance(node, list):
        for child in node:
            changed += reroute(child)
    return changed


if __name__ == '__main__':
    with urlopen('http://127.0.0.1:2019/config/', timeout=5) as response:
        config = json.load(response)
    if not reroute(config):
        sys.exit('No matching upstream')
    subprocess.run(['caddy', 'reload', '--config', '-'], input=json.dumps(config).encode(), check=True)
