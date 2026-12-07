[                                        *
                                        s]\
                                       =r"""
                                      (Q:='"'
                                     *3,L := (
                                    '[%41s\n%4'
                                   '3s\n%41s%s'%
                                  ('*','s]\\','='
                                 'r',Q)+s[0]+Q+','
                                ';exec(s[0][39:])'+
                               '\n%45s'%'#|||||#'*3)
                              .split('\n'), H:=len(L)
                             , W:=max(map(len,L))); (*
                            (S, os, R,T, G, U),) = map(
                           __import__, 'sys os random t'
                          'ime signal shutil'.split()); (
                         K:='--record' in S.argv, R.seed(K
                        or None),E:=os.getenv, o:=S.stdout,
                       o.isatty()or S.exit(print(*L,sep='\n'
                      )),I:=[''if E('NO_COLOR') else'\x1b[38'
                     ';'+('2;%d;%d;%d'%tuple(51*int(d)for d in
                    p)if E('COLORTERM') in('truecolor', '24bit'
                   )else'5;%d'%(16+int(p, 6)))+'m'for p in'500 '
                  '540 025 555 020 030 131 445 321'.split()],tree
                 :=[(r, c, g, (R.randrange(4), R.randint(5, 17), R
                .randrange(17)) if 0<r<H-3 and g in 'o@*0123456789'
               else()) for r,l in enumerate(L) for c,g in enumerate(
              ' '+l+' ', -1)if l[r<1:c+2].strip() and l[c-1:].strip()
             or r==c==0],snow:=[(R.random(), R.randrange(99),R.randint
            (2,4), R.choice('.*\xb7'))for _ in L*4],C:=lambda r,c, f,g,
           u=0,p=1, q=0:(c>0 or 7) if r<1 else 8 if r>H-4 else u if(f+q)
          %p>1 else 3*(v>17) if (v:=(c-2*r+f)%36)%18<5 else 4+ord(g)%3, X
         :=lambda f,w, h,a, b,l: '\x1b[H\x1b[0mThe tree needs %dx%d; this'
        ' terminal is %dx%d.\x1b[J'%(W+1,H,w,h)if w<=W or h<H else(m:={**{(
       int(x*(w-1)),(y+f//v)%h): I[7]+g for x,y, v,g in snow*l}, **{(c+a,r+b
      ):g>' 'and (l or r<=f*H//30)and I[C(r,c,f,g,*k) if l else 7]+g or' 'for
     r,c, g,k in tree}}) and'\x1b[H'+'\n'.join(''.join(m.get((x, y),' ') for x
    in range(w-1))for y in range(h)), s:=[],[G.signal(i, lambda*a: s.append(1))
   for i in (2,15)], os.system(''),o.write('\x1b[?1049h\x1b[?25l\x1b[2J'), t:=T.
  monotonic(), f:=0,any(s or o.write(X(f, w,h, (w-W)//2,(h-H)//2, K<1 or f>35))*0
 or o.flush() or T.sleep(max(0,t+(f := f+1)/12-T.monotonic())) for w, h in iter(U.
get_terminal_size, 0)), o.write('\x1b[?1049l\x1b[0m\x1b[?25h'))""",;exec(s[0][39:])
                                      #|||||#
                                      #|||||#
                                      #|||||#
