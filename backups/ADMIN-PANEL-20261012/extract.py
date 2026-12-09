#!/usr/bin/env python3
"""Helper to extract clean text from page_reader JSON outputs."""
import json
import sys
import re
from html.parser import HTMLParser

def strip_html(html):
    # Remove script/style
    html = re.sub(r'<script[^>]*>.*?</script>', '', html, flags=re.DOTALL|re.IGNORECASE)
    html = re.sub(r'<style[^>]*>.*?</style>', '', html, flags=re.DOTALL|re.IGNORECASE)
    html = re.sub(r'<!--.*?-->', '', html, flags=re.DOTALL)
    # Replace block tags with newlines
    html = re.sub(r'</(p|div|li|h1|h2|h3|h4|h5|h6|tr|table|section|article|header|footer)>', '\n', html, flags=re.IGNORECASE)
    html = re.sub(r'<br\s*/?>', '\n', html, flags=re.IGNORECASE)
    # Strip remaining tags
    text = re.sub(r'<[^>]+>', '', html)
    # Decode entities
    text = text.replace('&nbsp;', ' ').replace('&amp;', '&').replace('&lt;', '<').replace('&gt;', '>').replace('&quot;', '"').replace('&#39;', "'")
    text = re.sub(r'\n\s*\n', '\n\n', text)
    text = re.sub(r'[ \t]+', ' ', text)
    return text.strip()

def extract(path):
    with open(path) as f:
        d = json.load(f)
    data = d.get('data', {})
    title = data.get('title', '')
    url = data.get('url', '')
    desc = data.get('description', '')
    published = data.get('publishedTime', '')
    html = data.get('html', '')
    text = strip_html(html)
    return {'title': title, 'url': url, 'description': desc, 'published': published, 'text': text, 'len': len(text)}

if __name__ == '__main__':
    if len(sys.argv) < 2:
        print("Usage: extract.py <file.json> [max_chars]")
        sys.exit(1)
    path = sys.argv[1]
    maxc = int(sys.argv[2]) if len(sys.argv) > 2 else 8000
    info = extract(path)
    print("TITLE:", info['title'])
    print("URL:", info['url'])
    print("PUBLISHED:", info['published'])
    print("DESC:", info['description'])
    print("LEN:", info['len'])
    print("---")
    print(info['text'][:maxc])
