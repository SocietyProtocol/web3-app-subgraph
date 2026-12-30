#!/bin/bash
# Does Filebase answer? Asks what graph-node asks at its start. This image has no curl.
host=ipfs.filebase.io
answer=$(printf 'HEAD /ipfs/QmUNLLsPACCz1vLxQVkXqqLX5R1X345qqfHbsf67hvA3Nn HTTP/1.1\r\nHost: %s\r\nCache-Control: only-if-cached\r\nConnection: close\r\n\r\n' $host |
  timeout 10 openssl s_client -quiet -verify_return_error -verify_hostname $host -servername $host -connect $host:443 2> /dev/null)
[[ $answer =~ ^HTTP/1\.1\ (200|412) ]]
