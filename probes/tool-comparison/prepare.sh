#!/bin/bash
# One snapshot per change: product code just before it. "base" is version 3.2.0 itself.
# Run in an empty folder that holds a full clone of Solidus named solidus-full.
c=$1; d=wt/$c; [ -d $d ] && exit; mkdir -p $d
if [ $c = base ]; then at=v3.2.0; else at=$c~1; fi
git -C solidus-full archive $at -- core/app core/lib backend/app backend/lib api/app api/lib | tar x -C $d; rm -rf $d/core/lib/spree/testing_support
git -C $d init -q; git -C $d add -A; git -C $d -c user.name=x -c user.email=x@example.com commit -qm x
(cd $d && sem graph --json > ../$c.sem.json 2>/dev/null)
