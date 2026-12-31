/* Apex 26 — GarageData: the garage's Blender-authored tables, loaded LAZY.
 * The camera rigs' packed samples (GarageArrival's GARAGE ANGLE rigs) and the
 * crew clips' key tables (GarageCrewChoreo: ENTER / LEAVE / AFTER THE RACE crews
 * and the in-race pit crew), which the title never reads. Their ids, labels and
 * timings stay eager in the index blocks of js/garage/arrival.js and
 * js/garage/crew-choreo.js, so a saved angle or crew survives boot and every
 * picker lists them; until this file lands a rig angle plays the "cut" cameras
 * and a Blender crew plays the shipped one (LazyBundles.ensureGarageData: idle
 * prefetch, garage entry, SETTINGS, RACE!). The two @blender blocks are generated: rerun
 * tools/gen/blender/garage-camera-rigs.py and crew-choreo.py --write-runtime. The clip
 * playback after them (makeCrew: poses, support crew, props) is hand code. */
const GarageData = (function () {
  "use strict";
  // @blender-rigs:start
  // Blender 5.2.3 LTS (bpy module); tools/gen/blender/garage-camera-rigs.py; 49 samples over u: eye, aim (cm), fov (0.1 deg), two base64url chars each (+2048).
  // Source SHA256: 934f30550867c7605ec83b6c905a8a12d60fb250209774bf616348160e3424ca
  const RIGS = {"crane":{"label":"CRANE","n":49,"in":"kEgtlUgAhupspYkEgtlUgAhupspYkEgtlUgAhupspYkEgtlUgAhupspYkFgtlUgAhupspYkFgtlUgAhupspYkFgtlUf5htpxpYkGgtlTfZhnqGpYkGgtlTeshfqkpYkHgtlTd0hVrKpYkHgtlSc1hKrzpYkIgtlSb2g_sdpYkIgtlRa-g0tEpYkJgulRaGgrtkpYkJgulQZxglt7pYkKgulPamgjuEpYkKgulOcxgjuEpYkLgulMfLgjuEpYkMgvlLhDgjuEpYkMgvlJisgjuEpYkMgvlHkDgjuEpYkNgvlFlHgjuEpYkNgwlDl6gjuEpYkNgwlBmdgjuEpYkOgxk-mkgjuEpYkOgxk7mkgjuEpYkOgyk4mkgjuEpYkOgyk1mjgjuEpYkOg2kvmUgjuEpWkNg9kolugjuEpTkMhGkfk6gjuEpOkLhTkUj9gjuEpJkJhhkIi6gjuEpCkIhxj7h4gjuEo6kGiDjsg_gjt2oykEiWjegVgjs0oqkCiqjOgCgjrLohkAi-i_gAgjpmoZj-jSiwgAgjoCoQj8jmihgAgjmgoIj5j5iSgAgjlFoBj4kMiFgAgjjwn6j2kdh4gAgjiln0j0kshtgAgjhmnujzk6hjgAgjg0npjylFhbgAgjgRnljxlNhVgAgjgCnijwlShRgAgjgAnhjwlUhQgAgjgAng","out":"jSlKhagAhupsn0jSlKhagAhupsn0jSlKhZgAhupsn0jSlKhYgAhupsn0jSlKhWgAhupsn0jSlKhUgAhspfn0jSlKhSgAhloin0jSlKhQgAhanIn0jSlKhNgAhNlcn0jSlKhLgAg_jrn0jSlKhKgAgziDn0jSlKhIgAgpgyn0jSlKhHgAgkgGn0jSlKhGgAgjgAn0jSlJhHgAgjgEn0jQk_hUgAgjgUn3jMkshvgAgjgxn9jGkRiTgAgjhaoGi_jwi_gAgjiPoQi4jNjvgAgjjQociwiokhgAgjkUopioiFlSgAgjlXo2iihll_gAgjmapCichKmlgAgjnepMiYg3nDgAgjohpUiWgunUgAgjpkpYiWgtnagAgjqopYiWgtnegFgjrrpYiXgtnjgVgjsqpYiYgtnngvgjtxpYiZgunqhTgjuEpYibgunth-gjuEpYicgunwiygjuEpYiegunyjsgjuEpYiggvn1kqgjuEpYiigvn2ltgjuEpYikgvn4mfgjuEpYimgwn5mkgjuEpYiogwn7mkgjuEpYiqgwn8mkgjuEpYirgxn8mkgjuEpYitgxn9mkgjuEpYivgxn9mkgjuEpYiwgxn-mkgjuEpYiygyn-mkgjuEpYizgyn-mkgjuEpYizgyn-mkgjuEpYi0gyn-mkgjuEpYi0gyn-mkgjuEpY","home":"kEgtlUgAhupspYkEgtlUgAhupspYkEgtlUgAhupspYkEgtlUgAhupspYkFgtlUf8htpupYkFgtlUfShmqLpYkFgtlUeKhZq7pYkGgtlUcxhJr2pYkGgtlTbYg5sxpYkHgtlTaOgstjpYkHgtlTZigkuApYkIgtlSZggjuEpYkIgtlSbLgjuEpYkJgulRd7gjuEpYkJgulQgFgjuEpYkKgulPh_gjuEpYkKgulOjkgjuEpYkLgulNk0gjuEpYkLgulMlvgjuEpYkMgvlKmWgjuEpYkMgvlImkgjuEpYkNgvlHmkgjuEpYkNgwlFmkgjuEpYkNgwlCmkgjuEpYkOgwlAmkgjuEpYkOgxk9mkgjuEpYkOgxk7mkgjuEpYkOgyk4mkgjuEpYkOgzk0mhgjuEpYkOg6kulvgjuEpUkNhHknkjgjuEpNkNhYkdjFgjuEpFkMhtkShogjuEo6kLiFkGgggjtYovkKifj4gBgjq5ojkJi7jqgAgjosoXkIjWjbgAgjmeoLkGjxjLgAgjkdoAkEkKi8gAgjisn3kCkgisgAgjhUnukAkzidgAgjgYnoj-lCiOgAgjgBnjj8lMiAgAgjgAngj5lQhzgAgjgAngj2lShogAgjgAngj0lThegAgjgAngjylUhXgAgjgAngjxlUhSgAgjgAngjwlUhQgAgjgAng"},"orbit":{"label":"ORBIT","n":49,"in":"j8iMmagAhupsowj8iMmagAhupsowj8iMmagAhupsowj8iMmagAhupsowj8iMmagAhupsowj8iMmagAhupsowj8iMmaf5htpxowj8iMmafZhpqGowj8iMmaeshkqkowj8iMmad0hdrKowj8iMmac1hWrzowj8iMmab2hOsdowj8iMmaa-hHtEowj8iMmaaGhCtkowj8iMmaZxg-t7owj8iMmaamg8uEowj8iMmacxg8uEowj8iMmafLg8uEowj8iMmahDg8uEowj8iMmaisg8uEowj8iMmakDg8uEowj8iMmalHg8uEowj8iMmal6g8uEowj8iMmamdg8uEowj8iMmamkg8uEowj8iMmamkg8uEowj8iMmamkg8uEowj9iMmamjg8uEowkDiNmWmUg8uEowkPiOmMlug8uEovkhiQl-k6g8uEotk3iSlpj9g8uEorlPiVlQi6g8uEoplniYkwh4g8uEonl_ibkLg_g8t2olmTifjigVg8s0oimkiii0gCg8rLofmwimiDgAg8pmocm3iqhSgAg8oCoZm4iugggAg8mgoXmziyfwgAg8lFoUmqi1fEgAg8jwoSmdi4ebgAg8iloPmPi7d4gAg8hmoNl_i-dagAg8g0oLlxjAdCgAg8gRoKlljCcxgAg8gCoJlejDcngAg8gAoIlbjDcjgAg8gAoI","out":"loi-c2gAhupsoIloi-c2gAhupsoIloi-c2gAhupsoIloi-c2gAhupsoIloi-c2gAhupsoIloi-c2gAhtpfoIloi-c2gAhooioIloi-c2gAhhnIoIloi-c2gAhYlcoIloi-c2gAhPjroIloi-c2gAhHiDoIloi-c2gAhAgyoIloi-c2gAg8gGoIloi-c2gAg8gAoIlpi-c3gAg8gEoIl2i8dJgAg8gUoJmLi5dwgAg8gxoMmii1eogAg8haoPmzivfugAg8iPoTm4ipg_gAg8jQoYmtijiTgAg8kUodmTidjigAg8lXoiluiXkmgAg8maomlFiTlbgAg8neoqkfiPmAgAg8ohoukEiNmVgAg8pkowj8iMmbgAg8qoowj5iMmdgFg8rrowj3iMmegVg8sqowj1iMmfgvg8txowjziMmhhTg8uEowjyiMmih-g8uEowjwiMmjiyg8uEowjviMmjjsg8uEowjuiMmkkqg8uEowjtiMmlltg8uEowjsiMmlmfg8uEowjsiMmmmkg8uEowjriMmmmkg8uEowjqiMmmmkg8uEowjqiMmnmkg8uEowjqiMmnmkg8uEowjqiMmnmkg8uEowjpiMmnmkg8uEowjpiMmnmkg8uEowjpiMmnmkg8uEowjpiMmnmkg8uEowjpiMmnmkg8uEowjpiMmnmkg8uEow","home":"j8iMmagAhupsowj8iMmagAhupsowj8iMmagAhupsowj8iMmagAhupsowj8iMmaf8hupuowj8iMmafShoqLowj8iMmaeKhgq7owj8iMmacxhVr2owj8iMmabYhLsxowj8iMmaaOhCtjowj8iMmaZig9uAowj8iMmaZgg8uEowj8iMmabLg8uEowj8iMmad7g8uEowj8iMmagFg8uEowj8iMmah_g8uEowj8iMmajkg8uEowj8iMmak0g8uEowj8iMmalvg8uEowj8iMmamWg8uEowj8iMmamkg8uEowj8iMmamkg8uEowj8iMmamkg8uEowj8iMmamkg8uEowj8iMmamkg8uEowj8iMmamkg8uEowj8iMmamkg8uEowj8iMmamkg8uEowj-iMmZmhg8uEowkLiNmQlvg8uEovkjiPl8kjg8uEotlBiSlfjFg8uEoqliiVk3hog8uEonmCiZkGggg8tYojmcidjMgBg8q5ofmvihiLgAg8osobm3imhJgAg8meoXm2iqgHgAg8kdoTmsivfLgAg8isoQmbizeWgAg8hUoNmIi3drgAg8gYoKl3i7dMgAg8gBoJlqi9c4gAg8gAoIlkjAcvgAg8gAoIlfjBcpgAg8gAoIldjCcmgAg8gAoIlbjDckgAg8gAoIlbjDcjgAg8gAoIlbjDcjgAg8gAoI"},"dolly":{"label":"DOLLY","n":49,"in":"iqh9oSgAhupspEiqh9oSgAhupspEiqh9oSgAhupspEiqh9oSgAhupspEiqh9oSgAhupspEiqh9oSgAhupspEiqh9oSf5htpxpEirh9oRfZhqqGpEirh9oReshmqkpEirh9oQd0hhrKpEish9oQc1hbrzpEish9oPb2hVsdpEith9oOa-hPtEpEith9oNaGhLtkpEiuh9oMZxhHt7pEivh9oLamhGuEpEiwh9oJcxhGuEpEiyh9oIfLhGuEpEizh9oGhDhGuEpEi1h9oEishGuEpEi3h9oBkDhGuEpEi5h9n-lHhGuEpEi7h9n8l6hGuEpEi9h9n4mdhGuEpEjAh9n1mkhGuEpEjDh9nxmkhGuEpEjGh9ntmkhGuEpEjJh9nomjhGuEpEjNh9nhmUhGuEpDjSh9nYluhGuEpCjXh9nLk6hGuEpBjch8m8j9hGuEo_jih8mri6hGuEo8joh8mYh4hGuEo6juh7mDg_hGt2o3j0h7lsgVhGs0o0j6h7lUgChGrLoxkAh6k6gAhGpmoukGh6kfgAhGoCorkLh6kDgAhGmgookQh5jngAhGlFolkVh5jKgAhGjwojkZh5isgAhGilohkch4iOgAhGhmofkfh4hwgAhGg0oekhh4hSgAhGgRodkih4g1gAhGgCockih4gYgAhGgAockih4gKgAhGgAoc","out":"kih4eIgAhupsockih4eIgAhupsockih4eIgAhupsockih4eIgAhupsockih4eJgAhupsockih4eJgAhtpfockih4eKgAhpoiockih4eLgAhjnIockih4eMgAhclcockih4eOgAhVjrockih4eQgAhOiDockih4eSgAhJgyockih4eWgAhGgGockih4eZgAhGgAockih4efgAhGgEockih4e2gAhGgUodkih4ffgAhGgxofkih5gXgAhGhaojkih5hagAhGiPonkih6ikgAhGjQorkih7jwgAhGkUowkih7k9gAhGlXo0kih8mFgAhGmao5kih8nFgAhGneo9kih9n5gAhGohpBkih9oegAhGpkpDkih9ovgAhGqopEkih9oxgFhGrrpEkih9oygVhGsqpEkih9ozgvhGtxpEkhh9o0hThGuEpEkhh9o1h-hGuEpEkgh9o2iyhGuEpEkgh9o3jshGuEpEkfh9o3kqhGuEpEkeh9o4lthGuEpEkeh9o4mfhGuEpEkdh9o5mkhGuEpEkch9o5mkhGuEpEkch9o5mkhGuEpEkbh9o6mkhGuEpEkah9o6mkhGuEpEkah9o6mkhGuEpEkZh9o6mkhGuEpEkZh9o6mkhGuEpEkZh9o6mkhGuEpEkYh9o6mkhGuEpEkYh9o6mkhGuEpEkYh9o6mkhGuEpE","home":"iqh9oSgAhupspEiqh9oSgAhupspEiqh9oSgAhupspEiqh9oSgAhupspEiqh9oSf8hupupEiqh9oSfShqqLpEiqh9oSeKhjq7pEiqh9oRcxhar2pEirh9oRbYhSsxpEirh9oRaOhLtjpEirh9oQZihHuApEish9oPZghGuEpEish9oPbLhGuEpEith9oOd7hGuEpEiuh9oNgFhGuEpEivh9oMh_hGuEpEiwh9oKjkhGuEpEixh9oJk0hGuEpEiyh9oHlvhGuEpEi0h9oFmWhGuEpEi2h9oDmkhGuEpEi3h9oAmkhGuEpEi5h9n-mkhGuEpEi8h9n7mkhGuEpEi-h9n3mkhGuEpEjBh9n0mkhGuEpEjDh9nwmkhGuEpEjGh9nsmkhGuEpEjKh9nmmhhGuEpEjPh9nXlvhGuEpDjVh9nAkjhGuEpAjdh8mgjFhGuEo9jmh8l7hohGuEo5jvh7lRgghGtYo1j4h7klgBhGq5oxkBh6j4gAhGososkKh6jLgAhGmeookRh5iggAhGkdokkYh5h5gAhGisohkdh4hXgAhGhUoekhh4g8gAhGgYodkih4gpgAhGgBockih4gegAhGgAockih4gVgAhGgAockih4gQgAhGgAockih4gMgAhGgAockih4gLgAhGgAockih4gKgAhGgAockih4gKgAhGgAoc"},"rear":{"label":"REAR TRACK","n":49,"in":"fEiCY0gAhupsoIfEiCY0gAhupsoIfEiCY0gAhupsoIfEiCY0gAhupsoIfEiCY0gAhupsoIfEiCY0gAhupsoIfEiCY0f5htpxoIfEiCY0fZhrqGoIfEiCY0eshnqkoIfEiCY0d0hirKoIfEiCY0c1hdrzoIfEiCY0b2hYsdoIfEiCY0a-hTtEoIfEiCY0aGhPtkoIfEiCY0ZxhMt7oIfEiCY0amhLuEoIfEiCY0cxhLuEoIfEiCY0fLhLuEoIfEiCY0hDhLuEoIfEiCY0ishLuEoIfEiCY0kDhLuEoIfEiCY0lHhLuEoIfEiCY0l6hLuEoIfEiCY0mdhLuEoIfEiCY0mkhLuEoIfEiCY0mkhLuEoIfEiCY0mkhLuEoIfEiCY0mjhLuEoIfEiCYzmUhLuEoHfDiDYxluhLuEoEfCiEYuk6hLuEoBfAiGYqj9hLuEn9e_iIYmi6hLuEn4e9iKYgh4hLuEnye7iMYag_hLt2nse5iPYUgVhLs0nme2iSYNgChLrLnge0iWYGgAhLpmnaeyiZX_gAhLoCnUewidX4gAhLmgnPetihXwgAhLlFnKesilXpgAhLjwnFeqiqXigAhLilnBeoiuXbgAhLhmm-enizXUgAhLg0m7emi3XOgAhLgRm5emi8XIgAhLgCm4emjBXDgAhLgAm4emjDXBgAhLgAm4","out":"ewi0XQgAhupsnMewi0XQgAhupsnMewi0XQgAhupsnMewi0XQgAhupsnMewi0XQgAhupsnMewi0XQgAhtpfnMewi0XRgAhqoinMewi0XRgAhlnInMewi0XSgAhflcnMewi0XTgAhYjrnMewi0XUgAhSiDnMewi0XVgAhOgynMewi0XXgAhLgGnMewi0XZgAhLgAnMewi0XdgAhLgEnMeyixX0gAhLgUnPe0isYggAhLgxnUe4ilZcgAhLhance9icalgAhLiPnmfDiTb1gAhLjQnxfJiJdJgAhLkUn9fPh_edgAhLlXoKfUh2fsgAhLmaoWfZhvgygAhLneohfdhphqgAhLohopfhhliRgAhLpkovfihkijgAhLqoowfkhkitgFhLrrowflhki2gVhLsqowfmhli-gvhLtxowfnhljGhThLuEowfohljMh-hLuEowfohmjSiyhLuEowfphmjXjshLuEowfqhnjckqhLuEowfqhojglthLuEowfqhojjmfhLuEowfrhpjmmkhLuEowfrhqjpmkhLuEowfrhqjrmkhLuEowfshrjsmkhLuEowfshsjumkhLuEowfshsjumkhLuEowfshtjvmkhLuEowfshtjwmkhLuEowfshujwmkhLuEowfshujwmkhLuEowfshujwmkhLuEowfshujwmkhLuEow","home":"fEiCY0gAhupsoIfEiCY0gAhupsoIfEiCY0gAhupsoIfEiCY0gAhupsoIfEiCY0f8hupuoIfEiCY0fShqqLoIfEiCY0eKhkq7oIfEiCY0cxhdr2oIfEiCY0bYhVsxoIfEiCY0aOhPtjoIfEiCY0ZihMuAoIfEiCY0ZghLuEoIfEiCY0bLhLuEoIfEiCY0d7hLuEoIfEiCY0gFhLuEoIfEiCY0h_hLuEoIfEiCY0jkhLuEoIfEiCY0k0hLuEoIfEiCY0lvhLuEoIfEiCY0mWhLuEoIfEiCY0mkhLuEoIfEiCY0mkhLuEoIfEiCY0mkhLuEoIfEiCY0mkhLuEoIfEiCY0mkhLuEoIfEiCY0mkhLuEoIfEiCY0mkhLuEoIfEiCY0mkhLuEoIfEiCY0mhhLuEoIfDiEYxlvhLuEoFfBiHYrkjhLuEoAe_iKYjjFhLuEn5e8iPYahohLuEnxe5iVYPgghLtYnoe2ibYEgBhLq5nfezihX4gAhLosnXevinXtgAhLmenPetitXigAhLkdnHeqiyXYgAhLisnBeoi3XQgAhLhUm8eni7XKgAhLgYm5emi-XGgAhLgBm4emjAXEgAhLgAm4emjBXDgAhLgAm4emjCXCgAhLgAm4emjDXBgAhLgAm4emjDXBgAhLgAm4emjDXBgAhLgAm4emjDXBgAhLgAm4"},"drone":{"label":"DRONE","n":49,"in":"g8lUpEgAhupspEg8lUpEgAhupspEg9lUpEgAhupspEg_lUpEgAhupspEhBlUpEgAhupspEhElUpEgAhupspEhHlUpEf5htpxpEhKlUpEfZhoqGpEhOlUpEeshgqkpEhSlTpDd0hXrKpEhWlTpDc1hMrzpEhalTpDb2hCsdpEhelTpDa-g4tEpEhjlSpCaGgwtkpEhnlSpCZxgqt7pEhrlSpCamgouEpEhvlRpBcxgouEpEhzlRpBfLgouEpEh2lQpAhDgouEpEh5lPo_isgouEpEh8lOo-kDgouEpEh-lOo-lHgouEpEiAlNo9l6gouEpEiBlMo8mdgouEpEiClKo6mkgouEpEh_lJo2mkgouEpBhwlHoomkgouEo2hflEoWmjgouEouhRlCoEmUgouEophIk_nzlugouEomhBk9nik6gouEojg8k7nRj9gouEoig5k5nBi6gouEogg3k3mwh4gouEogg0k1mfg_got2ofgxkzmOgVgos0oegskyl8gCgorLodgkkwlqgAgopmobgbkvlWgAgooCoYgPkulDgAgomgoVgCktkxgAgolFoSf1ktkggAgojwoPfnkskRgAgoiloLfakskFgAgohmoIfNksj9gAgog0oGfDktj3gAgogRoEe7ktj0gAgogCoCe1kujygAgogAoBezkujygAgogAoB","out":"eckidMgAhupsoweckidMgAhupsoweckidMgAhupsoweckidMgAhupsoweckidNgAhupsoweckidNgAhtpfowedkjdOgAhmoiowedkjdPgAhcnIoweekkdQgAhPlcowefkldSgAhDjrowegkmdUgAg3iDowehkndWgAgugyowejkpdagAgpgGowelkrddgAgogAowenktdkgAgogEowetkweAgAgogUowe3k1eygAgogxowfDk6fzgAgohaowfRlAg7gAgoiPowfhlFiFgAgojQowfwlJjLgAgokUoxf_lMkJgAgolXozgOlOlCgAgomao3gclQl1gAgoneo7golSmhgAgoohpAg0lUnHgAgopkpFg9lWnngAgoqopJhElYoCgFgorrpOhLlaoWgVgosqpRhQlcomgvgotxpUhUldoxhTgouEpWhYleo4h-gouEpYhbleo7iygouEpYheleo8jsgouEpYhgleo-kqgouEpYhjleo_ltgouEpYhllepAmfgouEpYhmlepBmkgouEpYholepCmkgouEpYhplepCmkgouEpYhqlepDmkgouEpYhrlepDmkgouEpYhslepEmkgouEpYhtlepEmkgouEpYhtlepEmkgouEpYhulepEmkgouEpYhulepEmkgouEpYhulepEmkgouEpYhulepEmkgouEpY","home":"g8lUpEgAhupspEg8lUpEgAhupspEg-lUpEgAhupspEhAlTpDgAhupspEhDlTpDf8htpupEhHlTpDfShmqLpEhLlSpCeKhaq7pEhPlSpCcxhLr2pEhUlRpBbYg9sxpEhZlQpAaOgwtjpEhelQpAZigpuApEhjlPo_ZggouEpEholOo-bLgouEpEhtlOo-d7gouEpEhylNo9gFgouEpEh2lMo8h_gouEpEh6lMo8jkgouEpEh9lLo7k0gouEpEh_lLo7lvgouEpEiBlKo6mWgouEpEiClKo6mkgouEpEiClKo6mkgouEpEiAlKo5mkgouEpCh8lKo4mkgouEpAh4lJo2mkgouEo9hzlJoymkgouEo5htlHormkgouEo1hnlGoimkgouEoyhhlEoVmhgouEouhblBoDlvgouEoshUk-ntkjgouEophMk7nTjFgouEomhDk4m2hogouEokg5k0mZgggotYohgskyl7gBgoq5odgdkvldgAgoosoZgMkulBgAgomeoVf6ktkogAgokdoQfnkskSgAgoisoLfUkskBgAgohUoHfCksjzgAgogYoDeyktjogAgogBoAejktjggAgogAn9eWkujagAgogAn6eKkvjWgAgogAn4eBkwjUgAgogAn2d6kwjTgAgogAn1d1kxjSgAgogAn0d0kxjSgAgogAn0"},"steadicam":{"label":"STEADICAM","n":49,"in":"Y-iRiggAhupsowY-iRiggAhupsowY-iRiggAhupsowY-iRiggAhupsowY-iRiggAhupsowY-iRiggAhupsowY-iRigf5htpxowY-iRigfZhpqGowY-iRigeshkqkowY-iRigd0hdrKowY-iRifc1hWrzowY-iRifb2hOsdowY-iRifa-hHtEowY-iRifaGhCtkowY-iRifZxg-t7owY-iRieamg8uEowY-iRiecxg8uEowY-iRidfLg8uEowY-iRidhDg8uEowY-iRicisg8uEowY-iRickDg8uEowY-iRiblHg8uEowY-iRial6g8uEowY-iRiamdg8uEowY-iRiZmkg8uEowY-iRiYmkg8uEowY-iRiXmkg8uEowY-iRiVmjg8uEowY-iSiNmUg8uEotY9iTiBlug8uEopY8iTh1k6g8uEomY8iRhrj9g8uEojY7iPhji6g8uEogY7iQhZh4g8uEodY6iShQg_g8t2oaY6iThGgVg8s0oXY5iSg8gCg8rLoUY5iQgzgAg8pmoRY4iPgpgAg8oCoOY4iQgggAg8mgoKY3iSgWgAg8lFoHY3iTgMgAg8jwoFY2iRgCgAg8iloCY2iPf4gAg8hmn_Y1iPfwgAg8g0n7Y1iQfpgAg8gRn3Y0iRfegAg8gCn0Y0iRfOgAg8gAn0Y0iRfEgAg8gAn0","out":"Y0iRfOgAhupsn0Y0iRfOgAhupsn0Y0iRfOgAhupsn0Y0iRfOgAhupsn0Y0iRfOgAhupsn0Y0iRfOgAhtpfn0Y0iRfOgAhooin0Y0iRfOgAhhnIn0Y0iRfOgAhYlcn0Y0iRfOgAhPjrn0Y0iRfOgAhHiDn0Y0iRfOgAhAgyn0Y0iRfOgAg8gGn0Y0iRfOgAg8gAn0Y0iRfQgAg8gEn0Y1iSfggAg8gUn5Y2iTf3gAg8gxoAY3iRgJgAg8haoGY4iPgZgAg8iPoLY5iQgqgAg8jQoPY5iSg7gAg8kUoVY6iThMgAg8lXoaY7iRhcgAg8maofY8iPhvgAg8neokY9iQiFgAg8ohorY-iRiVgAg8pkowY-iRiXgAg8qoowY-iRiYgFg8rrowY-iRiZgVg8sqowY-iRiagvg8txowY-iRibhTg8uEowY-iRich-g8uEowY-iRiciyg8uEowY-iRidjsg8uEowY-iRiekqg8uEowY-iRieltg8uEowY-iRifmfg8uEowY-iRifmkg8uEowY-iRifmkg8uEowY-iRifmkg8uEowY-iRigmkg8uEowY-iRigmkg8uEowY-iRigmkg8uEowY-iRigmkg8uEowY-iRigmkg8uEowY-iRigmkg8uEowY-iRigmkg8uEowY-iRigmkg8uEowY-iRigmkg8uEow","home":"Y-iRiggAhupsowY-iRiggAhupsowY-iRiggAhupsowY-iRiggAhupsowY-iRigf8hupuowY-iRigfShoqLowY-iRigeKhgq7owY-iRigcxhVr2owY-iRigbYhLsxowY-iRigaOhCtjowY-iRigZig9uAowY-iRifZgg8uEowY-iRifbLg8uEowY-iRifd7g8uEowY-iRifgFg8uEowY-iRieh_g8uEowY-iRiejkg8uEowY-iRiek0g8uEowY-iRidlvg8uEowY-iRidmWg8uEowY-iRicmkg8uEowY-iRicmkg8uEowY-iRibmkg8uEowY-iRiamkg8uEowY-iRiZmkg8uEowY-iRiYmkg8uEowY-iRiYmkg8uEowY-iRiXmkg8uEowY-iRiTmhg8uEovY9iTiDlvg8uEoqY8iShykjg8uEolY7iPhljFg8uEogY7iQhXhog8uEocY6iThJggg8tYoYY5iSg7gBg8q5oTY4iPgtgAg8osoPY4iQgfgAg8meoKY3iTgRgAg8kdoGY2iSgEgAg8isoCY2iPf1gAg8hUn9Y1iQfmgAg8gYn4Y0iRfZgAg8gBn0Y0iRfRgAg8gAn0Y0iRfMgAg8gAn0Y0iRfIgAg8gAn0Y0iRfGgAg8gAn0Y0iRfEgAg8gAn0Y0iRfEgAg8gAn0Y0iRfEgAg8gAn0"}};
  // @blender-rigs:end
  // @blender-choreo:start
  // Blender 4.3.2; tools/gen/blender/crew-choreo.py; SINE ease-in-out keys.
  // Source SHA256: 874e77d6aa357348303b3ed6409b124625d16c5ac2ddcb33743fc448b05d64e1
  const CLIPS = {"marshal":{"dir":"in","extra":1.6,"len":10.3,"label":"MARSHAL CREW","actors":[{"prop":"none","lin":0,"ch":{"x":[0.0,1.7,1.85,1.7,3.4,3.1,7.65,3.1,8.8,2.2,9.3,2.2],"z":[0.0,4.6,1.85,4.6,3.4,9.7,7.65,9.7,8.8,3.4,9.3,3.4],"yaw":[0.0,0.0,1.6,0.268,3.4,0.268,3.75,-1.1,3.8,-1.1,5.6,-0.74,6.8,-2.4,7.2,-2.4,7.4,-3.0,8.8,-3.0,9.15,-1.571,9.3,-1.571],"walk":[0.0,0.0,1.85,0.0,3.4,-5.289,7.65,-5.289,8.8,-11.653,9.3,-11.653],"crouch":[0.0,0.0,9.3,0.0],"lean":[0.0,0.0,3.75,0.0,3.8,0.04,6.8,0.04,7.2,0.0,9.3,0.0],"handY":[0.0,0.85,3.75,0.85,3.8,1.5,6.8,1.5,7.2,0.85,9.15,0.85,9.3,1.62],"reach":[0.0,0.03,3.75,0.03,3.8,0.45,6.8,0.45,7.2,0.03,9.15,0.03,9.3,0.25],"wave":[0.0,0.0,3.75,0.0,3.8,1.0,6.8,1.0,7.2,0.0,9.3,0.0],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-2.7,6.65,-2.7,7.9,-2.0,10.0,-2.0],"z":[0.0,-4.4,6.65,-4.4,7.9,3.6,10.0,3.6],"yaw":[0.0,0.6,6.2,0.6,6.4,0.087,7.9,0.087,8.25,1.571,10.0,1.571],"walk":[0.0,0.0,6.65,0.0,7.9,-8.031,10.0,-8.031],"crouch":[0.0,0.0,8.6,0.0,9.0,0.34,10.0,0.0],"lean":[0.0,0.0,8.6,0.0,9.0,0.26,10.0,0.0],"handY":[0.0,0.85,8.6,0.85,9.0,0.5,10.0,0.85],"reach":[0.0,0.03,8.6,0.03,9.0,0.46,10.0,0.03],"wave":[0.0,0.0,8.6,0.0,9.0,0.2,10.0,0.0],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,2.8,8.65,2.8,9.4,1.55,10.3,1.55],"z":[0.0,-4.6,8.65,-4.6,9.4,-2.6,10.3,-2.6],"yaw":[0.0,-0.5,8.3,-0.5,8.4,-0.559,9.4,-0.559,9.75,-1.571,10.3,-1.571],"walk":[0.0,0.0,8.65,0.0,9.4,-2.358,10.3,-2.358],"crouch":[0.0,0.0,9.75,0.0,9.8,0.4,10.3,0.4],"lean":[0.0,0.0,9.75,0.0,9.8,0.28,10.3,0.28],"handY":[0.0,0.85,9.75,0.85,9.8,0.46,10.3,0.46],"reach":[0.0,0.03,9.75,0.03,9.8,0.42,10.3,0.42],"wave":[0.0,0.0,9.75,0.0,9.8,0.3,10.3,0.3],"hold":[0.0,0.0]}}]},"inspect":{"dir":"in","extra":4.2,"len":12.9,"label":"INSPECTION CREW","actors":[{"prop":"none","lin":0,"ch":{"x":[0.0,-3.3,8.5,-3.3,9.7,-1.6,11.6,-1.6,12.5,-2.6],"z":[0.0,1.7,12.5,1.7],"yaw":[0.0,1.571,12.5,1.571],"walk":[0.0,0.0,8.5,0.0,9.7,-1.7,11.6,-1.7,12.5,-0.7],"crouch":[0.0,0.0,9.7,0.0,10.0,0.4,11.5,0.0],"lean":[0.0,0.0,9.7,0.0,10.0,0.28,11.5,0.0],"handY":[0.0,0.85,9.7,0.85,10.0,0.46,11.5,0.85],"reach":[0.0,0.03,9.7,0.03,10.0,0.42,11.5,0.03],"wave":[0.0,0.0,9.7,0.0,10.0,0.3,11.5,0.0],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,3.3,8.65,3.3,9.85,1.6,11.75,1.6,12.65,2.6],"z":[0.0,1.7,12.65,1.7],"yaw":[0.0,-1.571,12.65,-1.571],"walk":[0.0,0.0,8.65,0.0,9.85,-1.7,11.75,-1.7,12.65,-0.7],"crouch":[0.0,0.0,9.85,0.0,10.15,0.4,11.65,0.0],"lean":[0.0,0.0,9.85,0.0,10.15,0.28,11.65,0.0],"handY":[0.0,0.85,9.85,0.85,10.15,0.46,11.65,0.85],"reach":[0.0,0.03,9.85,0.03,10.15,0.42,11.65,0.03],"wave":[0.0,0.0,9.85,0.0,10.15,0.3,11.65,0.0],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-3.3,8.8,-3.3,10.0,-1.6,11.9,-1.6,12.8,-2.6],"z":[0.0,-1.6,12.8,-1.6],"yaw":[0.0,1.571,12.8,1.571],"walk":[0.0,0.0,8.8,0.0,10.0,-1.7,11.9,-1.7,12.8,-0.7],"crouch":[0.0,0.0,10.0,0.0,10.3,0.4,11.8,0.0],"lean":[0.0,0.0,10.0,0.0,10.3,0.28,11.8,0.0],"handY":[0.0,0.85,10.0,0.85,10.3,0.46,11.8,0.85],"reach":[0.0,0.03,10.0,0.03,10.3,0.42,11.8,0.03],"wave":[0.0,0.0,10.0,0.0,10.3,0.3,11.8,0.0],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,3.3,8.95,3.3,10.15,1.6,12.05,1.6,12.95,2.6],"z":[0.0,-1.6,12.95,-1.6],"yaw":[0.0,-1.571,12.95,-1.571],"walk":[0.0,0.0,8.95,0.0,10.15,-1.7,12.05,-1.7,12.95,-0.708],"crouch":[0.0,0.0,10.15,0.0,10.45,0.4,11.95,0.0],"lean":[0.0,0.0,10.15,0.0,10.45,0.28,11.95,0.0],"handY":[0.0,0.85,10.15,0.85,10.45,0.46,11.95,0.85],"reach":[0.0,0.03,10.15,0.03,10.45,0.42,11.95,0.03],"wave":[0.0,0.0,10.15,0.0,10.45,0.3,11.95,0.0],"hold":[0.0,0.0]}},{"prop":"tablet","lin":0,"ch":{"x":[0.0,-4.2,8.85,-4.2,10.2,-1.75,12.2,-1.75],"z":[0.0,-4.8,8.85,-4.8,10.2,-0.2,12.2,-0.2],"yaw":[0.0,0.5,8.5,0.5,8.6,0.489,10.2,0.489,10.55,1.571,12.2,1.571],"walk":[0.0,0.0,8.85,0.0,10.2,-5.212,12.2,-5.212],"crouch":[0.0,0.0,8.5,0.0],"lean":[0.0,0.0,8.5,0.06,10.55,0.06,10.8,0.22,12.2,0.06],"handY":[0.0,0.85,8.5,1.12],"reach":[0.0,0.03,8.5,0.32],"wave":[0.0,0.0,8.5,0.0],"hold":[0.0,0.0,8.5,1.0]}}]},"debrief":{"dir":"in","extra":3.4,"len":12.1,"label":"DEBRIEF CREW","actors":[{"prop":"tablet","lin":0,"ch":{"x":[0.0,-4.0,8.75,-4.0,9.9,-1.5,11.6,-1.5],"z":[0.0,-3.2,8.75,-3.2,9.9,0.25,11.6,0.25],"yaw":[0.0,0.9,8.4,0.9,8.5,0.627,9.9,0.627,10.25,1.571,11.6,1.571],"walk":[0.0,0.0,8.75,0.0,9.9,-4.261,11.6,-4.261],"crouch":[0.0,0.0,8.4,0.0],"lean":[0.0,0.0,8.4,0.06,10.25,0.06,10.4,0.32,11.6,0.06],"handY":[0.0,0.85,8.4,1.12,10.25,1.12,10.4,1.15,11.6,1.12],"reach":[0.0,0.03,8.4,0.32,10.25,0.32,10.4,0.38,11.6,0.32],"wave":[0.0,0.0,8.4,0.0],"hold":[0.0,0.0,8.4,1.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,3.6,8.75,3.6,9.6,1.45,11.7,1.45],"z":[0.0,1.0,8.75,1.0,9.6,0.35,11.7,0.35],"yaw":[0.0,-1.571,8.5,-1.864,9.6,-1.864,9.95,-1.571,11.7,-1.571],"walk":[0.0,0.0,8.75,0.0,9.6,-2.246,11.7,-2.246],"crouch":[0.0,0.0,9.95,0.0,10.0,0.05,11.3,0.05,11.7,0.0],"lean":[0.0,0.0,9.95,0.0,10.0,0.38,11.3,0.38,11.7,0.0],"handY":[0.0,0.85,9.95,0.85,10.0,1.0,11.3,1.0,11.7,1.28],"reach":[0.0,0.03,9.95,0.03,10.0,0.6,11.3,0.6,11.7,0.3],"wave":[0.0,0.0,11.3,0.0,11.7,1.0],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,2.2,8.85,2.2,9.6,0.0,11.6,0.0],"z":[0.0,4.6,8.85,4.6,9.6,3.6,11.6,3.6],"yaw":[0.0,-2.4,8.6,-1.997,9.6,-1.997,9.95,3.142,11.6,3.142],"walk":[0.0,0.0,8.85,0.0,9.6,-2.417,11.6,-2.417],"crouch":[0.0,0.0,9.95,0.0,10.0,0.34,11.2,0.34,11.6,0.0],"lean":[0.0,0.0,9.95,0.0,10.0,0.26,11.2,0.26,11.6,0.0],"handY":[0.0,0.85,9.95,0.85,10.0,0.5,11.2,0.5,11.6,0.85],"reach":[0.0,0.03,9.95,0.03,10.0,0.46,11.2,0.46,11.6,0.03],"wave":[0.0,0.0,9.95,0.0,10.0,0.2,11.2,0.2,11.6,0.0],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-3.6,11.3,-3.6],"z":[0.0,-2.0,11.3,-2.0],"yaw":[0.0,1.571,11.3,1.571],"walk":[0.0,0.0,11.3,0.0],"crouch":[0.0,0.0,11.3,0.0],"lean":[0.0,0.0,11.3,0.0],"handY":[0.0,0.85,10.9,0.85,11.3,1.28],"reach":[0.0,0.03,10.9,0.03,11.3,0.3],"wave":[0.0,0.0,10.9,0.0,11.3,1.0],"hold":[0.0,0.0]}}]},"sendoff":{"dir":"out","extra":0.6,"len":11.159,"label":"SEND-OFF CREW","actors":[{"prop":"none","lin":0,"ch":{"x":[0.0,2.05,7.1,2.05],"z":[0.0,5.3,7.1,5.3],"yaw":[0.0,-1.221,7.1,-1.221],"walk":[0.0,0.0,7.1,0.0],"crouch":[0.0,0.0,7.1,0.0],"lean":[0.0,0.0,7.1,0.0],"handY":[0.0,0.85,2.205,0.85,2.805,1.88,6.6,1.88,7.1,1.28],"reach":[0.0,0.03,2.205,0.03,2.805,0.12,6.6,0.12,7.1,0.3],"wave":[0.0,0.0,2.205,0.0,2.805,0.6,6.6,0.6,7.1,1.0],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,2.75,7.1,2.75],"z":[0.0,4.5,7.1,4.5],"yaw":[0.0,-1.221,7.1,-1.221],"walk":[0.0,0.0,7.1,0.0],"crouch":[0.0,0.0,7.1,0.0],"lean":[0.0,0.0,7.1,0.0],"handY":[0.0,0.85,2.275,0.85,2.875,1.88,6.6,1.88,7.1,1.28],"reach":[0.0,0.03,2.275,0.03,2.875,0.12,6.6,0.12,7.1,0.3],"wave":[0.0,0.0,2.275,0.0,2.875,0.6,6.6,0.6,7.1,1.0],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,3.5,7.1,3.5],"z":[0.0,3.6,7.1,3.6],"yaw":[0.0,-1.221,7.1,-1.221],"walk":[0.0,0.0,7.1,0.0],"crouch":[0.0,0.0,7.1,0.0],"lean":[0.0,0.0,7.1,0.0],"handY":[0.0,0.85,2.35,0.85,2.95,1.88,6.6,1.88,7.1,1.28],"reach":[0.0,0.03,2.35,0.03,2.95,0.12,6.6,0.12,7.1,0.3],"wave":[0.0,0.0,2.35,0.0,2.95,0.6,6.6,0.6,7.1,1.0],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-2.05,7.1,-2.05],"z":[0.0,5.3,7.1,5.3],"yaw":[0.0,1.221,7.1,1.221],"walk":[0.0,0.0,7.1,0.0],"crouch":[0.0,0.0,7.1,0.0],"lean":[0.0,0.0,7.1,0.0],"handY":[0.0,0.85,2.205,0.85,2.805,1.88,6.6,1.88,7.1,1.28],"reach":[0.0,0.03,2.205,0.03,2.805,0.12,6.6,0.12,7.1,0.3],"wave":[0.0,0.0,2.205,0.0,2.805,0.6,6.6,0.6,7.1,1.0],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-2.75,7.1,-2.75],"z":[0.0,4.5,7.1,4.5],"yaw":[0.0,1.221,7.1,1.221],"walk":[0.0,0.0,7.1,0.0],"crouch":[0.0,0.0,7.1,0.0],"lean":[0.0,0.0,7.1,0.0],"handY":[0.0,0.85,2.275,0.85,2.875,1.88,6.6,1.88,7.1,1.28],"reach":[0.0,0.03,2.275,0.03,2.875,0.12,6.6,0.12,7.1,0.3],"wave":[0.0,0.0,2.275,0.0,2.875,0.6,6.6,0.6,7.1,1.0],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-3.5,7.1,-3.5],"z":[0.0,3.6,7.1,3.6],"yaw":[0.0,1.221,7.1,1.221],"walk":[0.0,0.0,7.1,0.0],"crouch":[0.0,0.0,7.1,0.0],"lean":[0.0,0.0,7.1,0.0],"handY":[0.0,0.85,2.35,0.85,2.95,1.88,6.6,1.88,7.1,1.28],"reach":[0.0,0.03,2.35,0.03,2.95,0.12,6.6,0.12,7.1,0.3],"wave":[0.0,0.0,2.35,0.0,2.95,0.6,6.6,0.6,7.1,1.0],"hold":[0.0,0.0]}}]},"pushout":{"dir":"out","extra":0,"len":10.559,"label":"PUSH-OUT CREW","actors":[{"prop":"none","lin":1,"ch":{"x":[0.0,0.5,6.8,0.5],"z":[0.0,-4.6,0.3,-4.6,0.333,-4.598,0.417,-4.575,0.5,-4.528,0.583,-4.459,0.667,-4.37,0.75,-4.265,0.833,-4.149,0.917,-4.025,1.0,-3.9,1.083,-3.777,1.167,-3.662,1.25,-3.561,1.333,-3.475,1.417,-3.41,1.5,-3.368,1.583,-3.351,1.6,-3.35,2.917,-3.35,3.0,-3.335,3.083,-3.3,3.167,-3.243,3.25,-3.166,3.333,-3.068,3.417,-2.949,3.5,-2.81,3.583,-2.649,3.667,-2.468,3.7,-2.389,6.8,-2.389],"yaw":[0.0,0.0,6.8,0.0],"walk":[0.0,0.0,0.3,0.0,0.333,-0.002,0.417,-0.025,0.5,-0.072,0.583,-0.141,0.667,-0.23,0.75,-0.335,0.833,-0.451,0.917,-0.575,1.0,-0.7,1.083,-0.823,1.167,-0.938,1.25,-1.039,1.333,-1.125,1.417,-1.19,1.5,-1.232,1.583,-1.249,1.6,-1.25,2.917,-1.25,3.0,-1.265,3.083,-1.3,3.167,-1.357,3.25,-1.434,3.333,-1.532,3.417,-1.651,3.5,-1.79,3.583,-1.951,3.667,-2.132,3.7,-2.211,6.8,-2.211],"crouch":[0.0,0.0,0.3,0.0,1.6,0.1,3.7,0.1,4.2,0.0,6.8,0.0],"lean":[0.0,0.0,0.3,0.0,1.6,0.22,3.7,0.22,4.2,0.0,6.8,0.0],"handY":[0.0,0.85,0.3,0.85,1.6,0.92,3.7,0.92,4.2,0.85,4.7,1.62,6.4,1.62,6.8,0.85],"reach":[0.0,0.03,0.3,0.03,1.6,0.5,3.7,0.5,4.2,0.03,4.7,0.25,6.4,0.25,6.8,0.03],"wave":[0.0,0.0,4.2,0.0,4.7,0.7,6.4,0.7,6.8,0.0],"hold":[0.0,0.0]}},{"prop":"none","lin":1,"ch":{"x":[0.0,-0.5,6.8,-0.5],"z":[0.0,-4.6,0.3,-4.6,0.333,-4.598,0.417,-4.575,0.5,-4.528,0.583,-4.459,0.667,-4.37,0.75,-4.265,0.833,-4.149,0.917,-4.025,1.0,-3.9,1.083,-3.777,1.167,-3.662,1.25,-3.561,1.333,-3.475,1.417,-3.41,1.5,-3.368,1.583,-3.351,1.6,-3.35,2.917,-3.35,3.0,-3.335,3.083,-3.3,3.167,-3.243,3.25,-3.166,3.333,-3.068,3.417,-2.949,3.5,-2.81,3.583,-2.649,3.667,-2.468,3.7,-2.389,6.8,-2.389],"yaw":[0.0,0.0,6.8,0.0],"walk":[0.0,0.0,0.3,0.0,0.333,-0.002,0.417,-0.025,0.5,-0.072,0.583,-0.141,0.667,-0.23,0.75,-0.335,0.833,-0.451,0.917,-0.575,1.0,-0.7,1.083,-0.823,1.167,-0.938,1.25,-1.039,1.333,-1.125,1.417,-1.19,1.5,-1.232,1.583,-1.249,1.6,-1.25,2.917,-1.25,3.0,-1.265,3.083,-1.3,3.167,-1.357,3.25,-1.434,3.333,-1.532,3.417,-1.651,3.5,-1.79,3.583,-1.951,3.667,-2.132,3.7,-2.211,6.8,-2.211],"crouch":[0.0,0.0,0.3,0.0,1.6,0.1,3.7,0.1,4.2,0.0,6.8,0.0],"lean":[0.0,0.0,0.3,0.0,1.6,0.22,3.7,0.22,4.2,0.0,6.8,0.0],"handY":[0.0,0.85,0.3,0.85,1.6,0.92,3.7,0.92,4.2,0.85,4.7,1.62,6.4,1.62,6.8,0.85],"reach":[0.0,0.03,0.3,0.03,1.6,0.5,3.7,0.5,4.2,0.03,4.7,0.25,6.4,0.25,6.8,0.03],"wave":[0.0,0.0,4.2,0.0,4.7,0.7,6.4,0.7,6.8,0.0],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,2.2,7.0,2.2],"z":[0.0,3.0,7.0,3.0],"yaw":[0.0,-1.271,7.0,-1.271],"walk":[0.0,0.0,7.0,0.0],"crouch":[0.0,0.0,7.0,0.0],"lean":[0.0,0.0,1.8,0.0,2.2,0.05,4.0,0.0,7.0,0.0],"handY":[0.0,0.85,1.8,0.85,2.2,1.45,4.0,1.88,6.5,1.88,7.0,1.28],"reach":[0.0,0.03,1.8,0.03,2.2,0.6,4.0,0.12,6.5,0.12,7.0,0.3],"wave":[0.0,0.0,1.8,0.0,2.2,0.2,4.0,0.6,6.5,0.6,7.0,1.0],"hold":[0.0,0.0]}}]},"check":{"dir":"out","extra":3.0,"len":13.559,"label":"FINAL CHECK CREW","actors":[{"prop":"none","lin":0,"ch":{"x":[0.0,-1.6,3.0,-1.6,4.2,-3.4,6.8,-3.4],"z":[0.0,1.7,3.0,1.7,4.2,1.9,6.8,1.9],"yaw":[0.0,1.571,6.8,1.571],"walk":[0.0,0.0,3.0,0.0,4.2,1.8,6.8,1.8],"crouch":[0.0,0.4,2.6,0.4,2.9,0.0,6.8,0.0],"lean":[0.0,0.28,2.6,0.28,2.9,0.0,6.8,0.0],"handY":[0.0,0.46,2.6,0.46,2.9,0.85,4.2,0.85,4.6,1.62,6.8,1.62],"reach":[0.0,0.42,2.6,0.42,2.9,0.03,4.2,0.03,4.6,0.25,6.8,0.25],"wave":[0.0,0.3,2.6,0.3,2.9,0.0,6.8,0.0],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,1.6,3.3,1.6,4.5,3.4,6.8,3.4],"z":[0.0,-1.6,3.3,-1.6,4.5,-1.8,6.8,-1.8],"yaw":[0.0,-1.571,6.8,-1.571],"walk":[0.0,0.0,3.3,0.0,4.5,1.8,6.8,1.8],"crouch":[0.0,0.4,2.9,0.4,3.2,0.0,6.8,0.0],"lean":[0.0,0.28,2.9,0.28,3.2,0.0,6.8,0.0],"handY":[0.0,0.46,2.9,0.46,3.2,0.85,4.5,0.85,4.9,1.62,6.8,1.62],"reach":[0.0,0.42,2.9,0.42,3.2,0.03,4.5,0.03,4.9,0.25,6.8,0.25],"wave":[0.0,0.3,2.9,0.3,3.2,0.0,6.8,0.0],"hold":[0.0,0.0]}},{"prop":"tablet","lin":0,"ch":{"x":[0.0,-1.55,3.2,-1.55,4.4,-3.0,4.8,-3.0],"z":[0.0,0.25,4.8,0.25],"yaw":[0.0,1.571,4.8,1.571],"walk":[0.0,0.0,3.2,0.0,4.4,1.45,4.8,1.45],"crouch":[0.0,0.0],"lean":[0.0,0.3,2.8,0.3,3.1,0.06],"handY":[0.0,1.12,4.4,1.12,4.8,1.4],"reach":[0.0,0.32],"wave":[0.0,0.0],"hold":[0.0,1.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,0.0,3.05,0.0,4.0,2.0,5.8,2.0],"z":[0.0,3.6,3.05,3.6,4.0,4.4,5.8,4.4],"yaw":[0.0,-3.142,2.7,-3.142,2.8,1.19,4.0,1.19,4.35,-1.571,5.8,-1.571],"walk":[0.0,0.0,3.05,0.0,4.0,-2.154,5.8,-2.154],"crouch":[0.0,0.34,2.4,0.34,2.7,0.0,5.8,0.0],"lean":[0.0,0.26,2.4,0.26,2.7,0.0,4.35,0.0,4.6,0.04,5.8,0.0],"handY":[0.0,0.5,2.4,0.5,2.7,0.85,4.35,0.85,4.6,1.5,5.8,1.88],"reach":[0.0,0.46,2.4,0.46,2.7,0.03,4.35,0.03,4.6,0.45,5.8,0.12],"wave":[0.0,0.2,2.4,0.2,2.7,0.0,4.35,0.0,4.6,1.0,5.8,0.6],"hold":[0.0,0.0]}}]},"pit":{"dir":"pit","extra":0,"len":2.2,"label":"PIT STOP CREW","actors":[{"prop":"jack","lin":0,"ch":{"x":[0.0,0.0,2.112,0.0,2.2,1.15],"z":[0.0,4.25,2.112,4.25,2.2,4.15],"yaw":[0.0,-3.142,2.2,-3.142],"walk":[0.0,0.0,2.09,0.0,2.112,-0.001,2.2,-0.1],"crouch":[0.0,0.12,0.242,0.24,1.914,0.24,2.09,0.12],"lean":[0.0,0.2,0.242,0.32,1.914,0.32,2.09,0.2],"handY":[0.0,0.92,0.242,0.64,1.914,0.64,2.09,0.92],"reach":[0.0,0.5,0.242,0.6,1.914,0.6,2.09,0.5],"wave":[0.0,0.0],"hold":[0.0,1.0,2.09,1.0]}},{"prop":"jack","lin":0,"ch":{"x":[0.0,0.0,2.134,0.0],"z":[0.0,-3.95,2.134,-3.95],"yaw":[0.0,0.0,2.134,0.0],"walk":[0.0,0.0,2.134,0.0],"crouch":[0.0,0.12,0.242,0.24,1.914,0.24,2.134,0.12],"lean":[0.0,0.2,0.242,0.32,1.914,0.32,2.134,0.2],"handY":[0.0,0.92,0.242,0.64,1.914,0.64,2.134,0.92],"reach":[0.0,0.5,0.242,0.6,1.914,0.6,2.134,0.5],"wave":[0.0,0.0],"hold":[0.0,1.0,2.134,1.0]}},{"prop":"gun","lin":0,"ch":{"x":[0.0,1.72,2.024,1.72],"z":[0.0,1.7,2.024,1.7],"yaw":[0.0,-1.571,2.024,-1.571],"walk":[0.0,0.0,2.024,0.0],"crouch":[0.0,0.45,0.308,0.45,0.374,0.4,1.452,0.4,1.54,0.45,1.848,0.45,2.024,0.0],"lean":[0.0,0.26,0.308,0.26,0.374,0.04,1.452,0.04,1.54,0.26,1.848,0.26,2.024,0.0],"handY":[0.0,0.42,0.308,0.42,0.374,0.5,1.452,0.5,1.54,0.42,1.848,0.42,2.024,1.62],"reach":[0.0,0.5,0.308,0.5,0.374,0.22,1.452,0.22,1.54,0.5,1.848,0.5,2.024,0.25],"wave":[0.0,0.25,0.308,0.25,0.374,0.0,1.54,0.0,1.716,0.25,1.848,0.0,2.024,0.0],"hold":[0.0,1.0,2.024,1.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,1.25,0.33,1.25,0.594,1.8,1.496,1.8,1.76,1.25,1.848,1.25,2.2,1.45],"z":[0.0,2.65,1.848,2.65,2.2,3.15],"yaw":[0.0,-2.646,2.2,-2.646],"walk":[0.0,0.0,0.33,0.0,0.594,0.262,1.496,0.262,1.76,-0.0,1.848,0.0,2.2,0.535],"crouch":[0.0,0.36,1.76,0.36,1.848,0.0],"lean":[0.0,0.26,1.76,0.26,1.848,0.0],"handY":[0.0,0.5,0.594,0.5,1.012,0.48,1.1,0.6,1.188,0.48,1.76,0.48,1.848,0.85],"reach":[0.0,0.55,1.76,0.55,1.848,0.03],"wave":[0.0,0.0,1.848,0.0],"hold":[0.0,0.0]}},{"prop":"gun","lin":0,"ch":{"x":[0.0,-1.72,2.024,-1.72],"z":[0.0,1.7,2.024,1.7],"yaw":[0.0,1.571,2.024,1.571],"walk":[0.0,0.0,2.024,0.0],"crouch":[0.0,0.45,0.308,0.45,0.374,0.4,1.452,0.4,1.54,0.45,1.848,0.45,2.024,0.0],"lean":[0.0,0.26,0.308,0.26,0.374,0.04,1.452,0.04,1.54,0.26,1.848,0.26,2.024,0.0],"handY":[0.0,0.42,0.308,0.42,0.374,0.5,1.452,0.5,1.54,0.42,1.848,0.42,2.024,1.62],"reach":[0.0,0.5,0.308,0.5,0.374,0.22,1.452,0.22,1.54,0.5,1.848,0.5,2.024,0.25],"wave":[0.0,0.25,0.308,0.25,0.374,0.0,1.54,0.0,1.716,0.25,1.848,0.0,2.024,0.0],"hold":[0.0,1.0,2.024,1.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-1.25,0.33,-1.25,0.594,-1.8,1.496,-1.8,1.76,-1.25,1.848,-1.25,2.2,-1.45],"z":[0.0,2.65,1.848,2.65,2.2,3.15],"yaw":[0.0,2.646,2.2,2.646],"walk":[0.0,0.0,0.33,0.0,0.594,0.262,1.496,0.262,1.76,-0.0,1.848,0.0,2.2,0.535],"crouch":[0.0,0.36,1.76,0.36,1.848,0.0],"lean":[0.0,0.26,1.76,0.26,1.848,0.0],"handY":[0.0,0.5,0.594,0.5,1.012,0.48,1.1,0.6,1.188,0.48,1.76,0.48,1.848,0.85],"reach":[0.0,0.55,1.76,0.55,1.848,0.03],"wave":[0.0,0.0,1.848,0.0],"hold":[0.0,0.0]}},{"prop":"gun","lin":0,"ch":{"x":[0.0,1.72,2.024,1.72],"z":[0.0,-1.6,2.024,-1.6],"yaw":[0.0,-1.571,2.024,-1.571],"walk":[0.0,0.0,2.024,0.0],"crouch":[0.0,0.45,0.308,0.45,0.374,0.4,1.452,0.4,1.54,0.45,1.848,0.45,2.024,0.0],"lean":[0.0,0.26,0.308,0.26,0.374,0.04,1.452,0.04,1.54,0.26,1.848,0.26,2.024,0.0],"handY":[0.0,0.42,0.308,0.42,0.374,0.5,1.452,0.5,1.54,0.42,1.848,0.42,2.024,1.62],"reach":[0.0,0.5,0.308,0.5,0.374,0.22,1.452,0.22,1.54,0.5,1.848,0.5,2.024,0.25],"wave":[0.0,0.25,0.308,0.25,0.374,0.0,1.54,0.0,1.716,0.25,1.848,0.0,2.024,0.0],"hold":[0.0,1.0,2.024,1.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,1.25,0.33,1.25,0.594,1.8,1.496,1.8,1.76,1.25,1.848,1.25,2.2,1.45],"z":[0.0,-2.55,1.848,-2.55,2.2,-3.05],"yaw":[0.0,-0.523,2.2,-0.523],"walk":[0.0,0.0,0.33,0.0,0.594,0.275,1.496,0.275,1.76,-0.0,1.848,0.0,2.2,0.533],"crouch":[0.0,0.36,1.76,0.36,1.848,0.0],"lean":[0.0,0.26,1.76,0.26,1.848,0.0],"handY":[0.0,0.5,0.594,0.5,1.012,0.48,1.1,0.6,1.188,0.48,1.76,0.48,1.848,0.85],"reach":[0.0,0.55,1.76,0.55,1.848,0.03],"wave":[0.0,0.0,1.848,0.0],"hold":[0.0,0.0]}},{"prop":"gun","lin":0,"ch":{"x":[0.0,-1.72,2.024,-1.72],"z":[0.0,-1.6,2.024,-1.6],"yaw":[0.0,1.571,2.024,1.571],"walk":[0.0,0.0,2.024,0.0],"crouch":[0.0,0.45,0.308,0.45,0.374,0.4,1.452,0.4,1.54,0.45,1.848,0.45,2.024,0.0],"lean":[0.0,0.26,0.308,0.26,0.374,0.04,1.452,0.04,1.54,0.26,1.848,0.26,2.024,0.0],"handY":[0.0,0.42,0.308,0.42,0.374,0.5,1.452,0.5,1.54,0.42,1.848,0.42,2.024,1.62],"reach":[0.0,0.5,0.308,0.5,0.374,0.22,1.452,0.22,1.54,0.5,1.848,0.5,2.024,0.25],"wave":[0.0,0.25,0.308,0.25,0.374,0.0,1.54,0.0,1.716,0.25,1.848,0.0,2.024,0.0],"hold":[0.0,1.0,2.024,1.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-1.25,0.33,-1.25,0.594,-1.8,1.496,-1.8,1.76,-1.25,1.848,-1.25,2.2,-1.45],"z":[0.0,-2.55,1.848,-2.55,2.2,-3.05],"yaw":[0.0,0.523,2.2,0.523],"walk":[0.0,0.0,0.33,0.0,0.594,0.275,1.496,0.275,1.76,-0.0,1.848,0.0,2.2,0.533],"crouch":[0.0,0.36,1.76,0.36,1.848,0.0],"lean":[0.0,0.26,1.76,0.26,1.848,0.0],"handY":[0.0,0.5,0.594,0.5,1.012,0.48,1.1,0.6,1.188,0.48,1.76,0.48,1.848,0.85],"reach":[0.0,0.55,1.76,0.55,1.848,0.03],"wave":[0.0,0.0,1.848,0.0],"hold":[0.0,0.0]}}]},"celebrate":{"dir":"in","extra":2.6,"len":15.11,"label":"CELEBRATION CREW","actors":[{"prop":"none","lin":0,"ch":{"x":[0.0,2.0,11.16,2.0,12.21,0.75,15.0,0.75],"z":[0.0,5.2,11.16,5.2,12.21,3.75,15.0,3.75],"yaw":[0.0,-1.221,10.71,-1.221,10.91,-2.43,12.21,-2.43,12.56,-2.944,15.0,-2.944],"walk":[0.0,0.0,11.16,-0.0,12.21,-1.914,15.0,-1.914],"crouch":[0.0,0.0,2.9,0.0,5.41,0.28,5.63,0.0,5.85,0.28,6.07,0.0,6.29,0.28,6.51,0.0,6.73,0.28,6.95,0.0,15.0,0.0],"lean":[0.0,0.0,2.9,0.0,5.41,0.12,5.63,0.0,5.85,0.12,6.07,0.0,6.29,0.12,6.51,0.0,6.73,0.12,6.95,0.0,15.0,0.0],"handY":[0.0,0.85,2.4,0.85,2.9,1.88,5.41,0.95,5.63,1.85,5.85,0.95,6.07,1.85,6.29,0.95,6.51,1.85,6.73,0.95,6.95,1.85,7.6,1.88,12.56,1.88,12.71,1.28,13.7,1.28,14.1,1.88,15.0,1.88],"reach":[0.0,0.03,2.4,0.03,2.9,0.12,5.41,0.3,5.63,0.14,5.85,0.3,6.07,0.14,6.29,0.3,6.51,0.14,6.73,0.3,6.95,0.14,7.6,0.12,12.56,0.12,12.71,0.3,13.7,0.3,14.1,0.12,15.0,0.12],"wave":[0.0,0.0,2.4,0.0,2.9,0.6,5.41,0.0,5.63,0.8,5.85,0.0,6.07,0.8,6.29,0.0,6.51,0.8,6.73,0.0,6.95,0.8,7.6,0.6,12.56,0.6,12.71,1.0,13.7,1.0,14.1,0.6,15.0,0.6],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,2.7,11.31,2.7,12.36,1.7,15.0,1.7],"z":[0.0,4.5,11.31,4.5,12.36,2.3,15.0,2.3],"yaw":[0.0,-1.221,10.86,-1.221,11.06,-2.715,12.36,-2.715,12.71,-2.505,15.0,-2.505],"walk":[0.0,0.0,11.31,-0.0,12.36,-2.417,15.0,-2.417],"crouch":[0.0,0.0,3.02,0.0,5.5,0.28,5.72,0.0,5.94,0.28,6.16,0.0,6.38,0.28,6.6,0.0,6.82,0.28,7.04,0.0,15.0,0.0],"lean":[0.0,0.0,3.02,0.0,5.5,0.12,5.72,0.0,5.94,0.12,6.16,0.0,6.38,0.12,6.6,0.0,6.82,0.12,7.04,0.0,15.0,0.0],"handY":[0.0,0.85,2.52,0.85,3.02,1.88,5.5,0.95,5.72,1.85,5.94,0.95,6.16,1.85,6.38,0.95,6.6,1.85,6.82,0.95,7.04,1.85,7.6,1.88,12.71,1.88,12.86,1.28,13.7,1.28,14.1,1.88,15.0,1.88],"reach":[0.0,0.03,2.52,0.03,3.02,0.12,5.5,0.3,5.72,0.14,5.94,0.3,6.16,0.14,6.38,0.3,6.6,0.14,6.82,0.3,7.04,0.14,7.6,0.12,12.71,0.12,12.86,0.3,13.7,0.3,14.1,0.12,15.0,0.12],"wave":[0.0,0.0,2.52,0.0,3.02,0.6,5.5,0.0,5.72,0.8,5.94,0.0,6.16,0.8,6.38,0.0,6.6,0.8,6.82,0.0,7.04,0.8,7.6,0.6,12.71,0.6,12.86,1.0,13.7,1.0,14.1,0.6,15.0,0.6],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,3.4,11.46,3.4,12.51,1.75,15.0,1.75],"z":[0.0,3.7,11.46,3.7,12.51,0.7,15.0,0.7],"yaw":[0.0,-1.221,11.01,-1.221,11.21,-2.639,12.51,-2.639,12.86,-1.951,15.0,-1.951],"walk":[0.0,0.0,11.46,-0.0,12.51,-3.424,15.0,-3.424],"crouch":[0.0,0.0,3.14,0.0,5.59,0.28,5.81,0.0,6.03,0.28,6.25,0.0,6.47,0.28,6.69,0.0,6.91,0.28,7.13,0.0,15.0,0.0],"lean":[0.0,0.0,3.14,0.0,5.59,0.12,5.81,0.0,6.03,0.12,6.25,0.0,6.47,0.12,6.69,0.0,6.91,0.12,7.13,0.0,15.0,0.0],"handY":[0.0,0.85,2.64,0.85,3.14,1.88,5.59,0.95,5.81,1.85,6.03,0.95,6.25,1.85,6.47,0.95,6.69,1.85,6.91,0.95,7.13,1.85,7.6,1.88,12.86,1.88,13.01,1.28,13.7,1.28,14.1,1.88,15.0,1.88],"reach":[0.0,0.03,2.64,0.03,3.14,0.12,5.59,0.3,5.81,0.14,6.03,0.3,6.25,0.14,6.47,0.3,6.69,0.14,6.91,0.3,7.13,0.14,7.6,0.12,12.86,0.12,13.01,0.3,13.7,0.3,14.1,0.12,15.0,0.12],"wave":[0.0,0.0,2.64,0.0,3.14,0.6,5.59,0.0,5.81,0.8,6.03,0.0,6.25,0.8,6.47,0.0,6.69,0.8,6.91,0.0,7.13,0.8,7.6,0.6,12.86,0.6,13.01,1.0,13.7,1.0,14.1,0.6,15.0,0.6],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,4.1,11.61,4.1,12.66,1.8,15.0,1.8],"z":[0.0,2.9,11.61,2.9,12.66,-0.9,15.0,-0.9],"yaw":[0.0,-1.221,11.16,-1.221,11.36,-2.597,12.66,-2.597,13.01,-1.107,15.0,-1.107],"walk":[0.0,0.0,11.61,-0.0,12.66,-4.442,15.0,-4.442],"crouch":[0.0,0.0,3.26,0.0,5.68,0.28,5.9,0.0,6.12,0.28,6.34,0.0,6.56,0.28,6.78,0.0,7.0,0.28,7.22,0.0,15.0,0.0],"lean":[0.0,0.0,3.26,0.0,5.68,0.12,5.9,0.0,6.12,0.12,6.34,0.0,6.56,0.12,6.78,0.0,7.0,0.12,7.22,0.0,15.0,0.0],"handY":[0.0,0.85,2.76,0.85,3.26,1.88,5.68,0.95,5.9,1.85,6.12,0.95,6.34,1.85,6.56,0.95,6.78,1.85,7.0,0.95,7.22,1.85,7.6,1.88,13.01,1.88,13.16,1.28,13.7,1.28,14.1,1.88,15.0,1.88],"reach":[0.0,0.03,2.76,0.03,3.26,0.12,5.68,0.3,5.9,0.14,6.12,0.3,6.34,0.14,6.56,0.3,6.78,0.14,7.0,0.3,7.22,0.14,7.6,0.12,13.01,0.12,13.16,0.3,13.7,0.3,14.1,0.12,15.0,0.12],"wave":[0.0,0.0,2.76,0.0,3.26,0.6,5.68,0.0,5.9,0.8,6.12,0.0,6.34,0.8,6.56,0.0,6.78,0.8,7.0,0.0,7.22,0.8,7.6,0.6,13.01,0.6,13.16,1.0,13.7,1.0,14.1,0.6,15.0,0.6],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-2.0,11.26,-2.0,12.31,-0.75,15.0,-0.75],"z":[0.0,5.2,11.26,5.2,12.31,3.75,15.0,3.75],"yaw":[0.0,1.221,10.81,1.221,11.01,2.43,12.31,2.43,12.66,2.944,15.0,2.944],"walk":[0.0,0.0,11.26,-0.0,12.31,-1.914,15.0,-1.914],"crouch":[0.0,0.0,3.1,0.0,5.63,0.28,5.85,0.0,6.07,0.28,6.29,0.0,6.51,0.28,6.73,0.0,6.95,0.28,7.17,0.0,15.0,0.0],"lean":[0.0,0.0,3.1,0.0,5.63,0.12,5.85,0.0,6.07,0.12,6.29,0.0,6.51,0.12,6.73,0.0,6.95,0.12,7.17,0.0,15.0,0.0],"handY":[0.0,0.85,2.6,0.85,3.1,1.88,5.63,0.95,5.85,1.85,6.07,0.95,6.29,1.85,6.51,0.95,6.73,1.85,6.95,0.95,7.17,1.85,7.6,1.88,12.66,1.88,12.81,1.28,13.7,1.28,14.1,1.88,15.0,1.88],"reach":[0.0,0.03,2.6,0.03,3.1,0.12,5.63,0.3,5.85,0.14,6.07,0.3,6.29,0.14,6.51,0.3,6.73,0.14,6.95,0.3,7.17,0.14,7.6,0.12,12.66,0.12,12.81,0.3,13.7,0.3,14.1,0.12,15.0,0.12],"wave":[0.0,0.0,2.6,0.0,3.1,0.6,5.63,0.0,5.85,0.8,6.07,0.0,6.29,0.8,6.51,0.0,6.73,0.8,6.95,0.0,7.17,0.8,7.6,0.6,12.66,0.6,12.81,1.0,13.7,1.0,14.1,0.6,15.0,0.6],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-2.7,11.41,-2.7,12.46,-1.7,15.0,-1.7],"z":[0.0,4.5,11.41,4.5,12.46,2.3,15.0,2.3],"yaw":[0.0,1.221,10.96,1.221,11.16,2.715,12.46,2.715,12.81,2.505,15.0,2.505],"walk":[0.0,0.0,11.41,-0.0,12.46,-2.417,15.0,-2.417],"crouch":[0.0,0.0,3.22,0.0,5.72,0.28,5.94,0.0,6.16,0.28,6.38,0.0,6.6,0.28,6.82,0.0,7.04,0.28,7.26,0.0,15.0,0.0],"lean":[0.0,0.0,3.22,0.0,5.72,0.12,5.94,0.0,6.16,0.12,6.38,0.0,6.6,0.12,6.82,0.0,7.04,0.12,7.26,0.0,15.0,0.0],"handY":[0.0,0.85,2.72,0.85,3.22,1.88,5.72,0.95,5.94,1.85,6.16,0.95,6.38,1.85,6.6,0.95,6.82,1.85,7.04,0.95,7.26,1.85,7.6,1.88,12.81,1.88,12.96,1.28,13.7,1.28,14.1,1.88,15.0,1.88],"reach":[0.0,0.03,2.72,0.03,3.22,0.12,5.72,0.3,5.94,0.14,6.16,0.3,6.38,0.14,6.6,0.3,6.82,0.14,7.04,0.3,7.26,0.14,7.6,0.12,12.81,0.12,12.96,0.3,13.7,0.3,14.1,0.12,15.0,0.12],"wave":[0.0,0.0,2.72,0.0,3.22,0.6,5.72,0.0,5.94,0.8,6.16,0.0,6.38,0.8,6.6,0.0,6.82,0.8,7.04,0.0,7.26,0.8,7.6,0.6,12.81,0.6,12.96,1.0,13.7,1.0,14.1,0.6,15.0,0.6],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-3.4,11.56,-3.4,12.61,-1.75,15.0,-1.75],"z":[0.0,3.7,11.56,3.7,12.61,0.7,15.0,0.7],"yaw":[0.0,1.221,11.11,1.221,11.31,2.639,12.61,2.639,12.96,1.951,15.0,1.951],"walk":[0.0,0.0,11.56,-0.0,12.61,-3.424,15.0,-3.424],"crouch":[0.0,0.0,3.34,0.0,5.81,0.28,6.03,0.0,6.25,0.28,6.47,0.0,6.69,0.28,6.91,0.0,7.13,0.28,7.35,0.0,15.0,0.0],"lean":[0.0,0.0,3.34,0.0,5.81,0.12,6.03,0.0,6.25,0.12,6.47,0.0,6.69,0.12,6.91,0.0,7.13,0.12,7.35,0.0,15.0,0.0],"handY":[0.0,0.85,2.84,0.85,3.34,1.88,5.81,0.95,6.03,1.85,6.25,0.95,6.47,1.85,6.69,0.95,6.91,1.85,7.13,0.95,7.35,1.85,7.6,1.88,12.96,1.88,13.11,1.28,13.7,1.28,14.1,1.88,15.0,1.88],"reach":[0.0,0.03,2.84,0.03,3.34,0.12,5.81,0.3,6.03,0.14,6.25,0.3,6.47,0.14,6.69,0.3,6.91,0.14,7.13,0.3,7.35,0.14,7.6,0.12,12.96,0.12,13.11,0.3,13.7,0.3,14.1,0.12,15.0,0.12],"wave":[0.0,0.0,2.84,0.0,3.34,0.6,5.81,0.0,6.03,0.8,6.25,0.0,6.47,0.8,6.69,0.0,6.91,0.8,7.13,0.0,7.35,0.8,7.6,0.6,12.96,0.6,13.11,1.0,13.7,1.0,14.1,0.6,15.0,0.6],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-4.1,11.71,-4.1,12.76,-1.8,15.0,-1.8],"z":[0.0,2.9,11.71,2.9,12.76,-0.9,15.0,-0.9],"yaw":[0.0,1.221,11.26,1.221,11.46,2.597,12.76,2.597,13.11,1.107,15.0,1.107],"walk":[0.0,0.0,11.71,-0.0,12.76,-4.442,15.0,-4.442],"crouch":[0.0,0.0,3.46,0.0,5.9,0.28,6.12,0.0,6.34,0.28,6.56,0.0,6.78,0.28,7.0,0.0,7.22,0.28,7.44,0.0,15.0,0.0],"lean":[0.0,0.0,3.46,0.0,5.9,0.12,6.12,0.0,6.34,0.12,6.56,0.0,6.78,0.12,7.0,0.0,7.22,0.12,7.44,0.0,15.0,0.0],"handY":[0.0,0.85,2.96,0.85,3.46,1.88,5.9,0.95,6.12,1.85,6.34,0.95,6.56,1.85,6.78,0.95,7.0,1.85,7.22,0.95,7.44,1.85,7.6,1.88,13.11,1.88,13.26,1.28,13.7,1.28,14.1,1.88,15.0,1.88],"reach":[0.0,0.03,2.96,0.03,3.46,0.12,5.9,0.3,6.12,0.14,6.34,0.3,6.56,0.14,6.78,0.3,7.0,0.14,7.22,0.3,7.44,0.14,7.6,0.12,13.11,0.12,13.26,0.3,13.7,0.3,14.1,0.12,15.0,0.12],"wave":[0.0,0.0,2.96,0.0,3.46,0.6,5.9,0.0,6.12,0.8,6.34,0.0,6.56,0.8,6.78,0.0,7.0,0.8,7.22,0.0,7.44,0.8,7.6,0.6,13.11,0.6,13.26,1.0,13.7,1.0,14.1,0.6,15.0,0.6],"hold":[0.0,0.0]}}],"result":"win","mix":false},"applause":{"dir":"in","extra":2.4,"len":13.52,"label":"PODIUM CREW","actors":[{"prop":"none","lin":0,"ch":{"x":[0.0,2.2,10.37,2.2,10.82,2.8,13.12,2.8],"z":[0.0,5.0,10.37,5.0,10.82,4.35,13.12,4.35],"yaw":[0.0,-1.221,10.02,-1.221,10.12,2.396,10.82,2.396,11.17,2.447,13.12,2.447],"walk":[0.0,0.0,10.37,0.0,10.82,-0.884,11.17,-0.885,13.12,-0.885],"crouch":[0.0,0.0,13.12,0.0],"lean":[0.0,0.0,11.17,0.0,11.22,0.08,11.42,0.1,11.82,0.0,13.12,0.0],"handY":[0.0,0.85,2.6,0.85,3.0,1.28,9.82,1.28,10.02,0.85,11.17,0.85,11.22,1.62,11.42,1.36,11.82,1.28,13.12,1.28],"reach":[0.0,0.03,2.6,0.03,3.0,0.3,9.82,0.3,10.02,0.03,11.17,0.03,11.22,0.5,11.42,0.52,11.82,0.3,13.12,0.3],"wave":[0.0,0.0,2.6,0.0,3.0,1.0,9.82,1.0,10.02,0.0,11.42,0.0,11.82,1.0,13.12,1.0],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,3.0,10.27,3.0,11.32,1.6,13.12,1.6],"z":[0.0,4.1,10.27,4.1,11.32,0.25,13.12,0.25],"yaw":[0.0,-1.221,9.97,-1.221,10.02,-2.793,11.32,-2.793,11.67,-1.571,13.12,-1.571],"walk":[0.0,0.0,10.27,0.0,11.32,-4.097,13.12,-4.097],"crouch":[0.0,0.0,13.12,0.0],"lean":[0.0,0.0,11.67,0.0,11.82,0.08,12.07,0.1,12.52,0.0,13.12,0.0],"handY":[0.0,0.85,2.7,0.85,3.1,1.28,9.82,1.28,9.97,0.85,11.67,0.85,11.82,1.62,12.07,1.36,12.52,1.62,13.12,1.62],"reach":[0.0,0.03,2.7,0.03,3.1,0.3,9.82,0.3,9.97,0.03,11.67,0.03,11.82,0.5,12.07,0.52,12.52,0.25,13.12,0.25],"wave":[0.0,0.0,2.7,0.0,3.1,1.0,9.82,1.0,9.97,0.0,13.12,0.0],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,3.8,10.37,3.8,10.82,3.3,13.12,3.3],"z":[0.0,3.2,10.37,3.2,10.82,3.75,13.12,3.75],"yaw":[0.0,-1.221,10.02,-1.221,10.12,-0.738,10.82,-0.738,11.17,-0.695,13.12,-0.695],"walk":[0.0,0.0,10.37,0.0,10.82,-0.743,13.12,-0.743],"crouch":[0.0,0.0,13.12,0.0],"lean":[0.0,0.0,11.17,0.0,11.22,0.08,11.42,0.1,11.82,0.0,13.12,0.0],"handY":[0.0,0.85,2.8,0.85,3.2,1.28,9.82,1.28,10.02,0.85,11.17,0.85,11.22,1.62,11.42,1.36,11.82,1.28,13.12,1.28],"reach":[0.0,0.03,2.8,0.03,3.2,0.3,9.82,0.3,10.02,0.03,11.17,0.03,11.22,0.5,11.42,0.52,11.82,0.3,13.12,0.3],"wave":[0.0,0.0,2.8,0.0,3.2,1.0,9.82,1.0,10.02,0.0,11.42,0.0,11.82,1.0,13.12,1.0],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-2.2,10.67,-2.2,11.12,-2.8,13.42,-2.8],"z":[0.0,5.0,10.67,5.0,11.12,4.35,13.42,4.35],"yaw":[0.0,1.221,10.32,1.221,10.42,-2.396,11.12,-2.396,11.47,-2.447,13.42,-2.447],"walk":[0.0,0.0,10.67,0.0,11.12,-0.884,11.47,-0.885,13.42,-0.885],"crouch":[0.0,0.0,13.42,0.0],"lean":[0.0,0.0,11.47,0.0,11.52,0.08,11.72,0.1,12.12,0.0,13.42,0.0],"handY":[0.0,0.85,2.6,0.85,3.0,1.28,10.12,1.28,10.32,0.85,11.47,0.85,11.52,1.62,11.72,1.36,12.12,1.28,13.42,1.28],"reach":[0.0,0.03,2.6,0.03,3.0,0.3,10.12,0.3,10.32,0.03,11.47,0.03,11.52,0.5,11.72,0.52,12.12,0.3,13.42,0.3],"wave":[0.0,0.0,2.6,0.0,3.0,1.0,10.12,1.0,10.32,0.0,11.72,0.0,12.12,1.0,13.42,1.0],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-3.0,10.57,-3.0,11.62,-1.6,13.42,-1.6],"z":[0.0,4.1,10.57,4.1,11.62,0.25,13.42,0.25],"yaw":[0.0,1.221,10.27,1.221,10.32,2.793,11.62,2.793,11.97,1.571,13.42,1.571],"walk":[0.0,0.0,10.57,0.0,11.62,-4.097,13.42,-4.097],"crouch":[0.0,0.0,13.42,0.0],"lean":[0.0,0.0,11.97,0.0,12.12,0.08,12.37,0.1,12.82,0.0,13.42,0.0],"handY":[0.0,0.85,2.7,0.85,3.1,1.28,10.12,1.28,10.27,0.85,11.97,0.85,12.12,1.62,12.37,1.36,12.82,1.62,13.42,1.62],"reach":[0.0,0.03,2.7,0.03,3.1,0.3,10.12,0.3,10.27,0.03,11.97,0.03,12.12,0.5,12.37,0.52,12.82,0.25,13.42,0.25],"wave":[0.0,0.0,2.7,0.0,3.1,1.0,10.12,1.0,10.27,0.0,13.42,0.0],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-3.8,10.67,-3.8,11.12,-3.3,13.42,-3.3],"z":[0.0,3.2,10.67,3.2,11.12,3.75,13.42,3.75],"yaw":[0.0,1.221,10.32,1.221,10.42,0.738,11.12,0.738,11.47,0.695,13.42,0.695],"walk":[0.0,0.0,10.67,0.0,11.12,-0.743,13.42,-0.743],"crouch":[0.0,0.0,13.42,0.0],"lean":[0.0,0.0,11.47,0.0,11.52,0.08,11.72,0.1,12.12,0.0,13.42,0.0],"handY":[0.0,0.85,2.8,0.85,3.2,1.28,10.12,1.28,10.32,0.85,11.47,0.85,11.52,1.62,11.72,1.36,12.12,1.28,13.42,1.28],"reach":[0.0,0.03,2.8,0.03,3.2,0.3,10.12,0.3,10.32,0.03,11.47,0.03,11.52,0.5,11.72,0.52,12.12,0.3,13.42,0.3],"wave":[0.0,0.0,2.8,0.0,3.2,1.0,10.12,1.0,10.32,0.0,11.72,0.0,12.12,1.0,13.42,1.0],"hold":[0.0,0.0]}}],"result":"podium","mix":false},"recover":{"dir":"in","extra":3.0,"len":17.06,"label":"RECOVERY CREW","actors":[{"prop":"none","lin":1,"ch":{"x":[0.0,-17.9,1.833,-17.898,1.917,-17.873,2.0,-17.821,2.083,-17.743,2.167,-17.64,2.25,-17.513,2.333,-17.362,2.417,-17.188,2.5,-16.992,2.667,-16.538,2.833,-16.005,2.917,-15.712,3.083,-15.075,3.25,-14.376,3.417,-13.621,3.667,-12.4,3.917,-11.092,4.25,-9.249,4.75,-6.381,5.083,-4.476,5.333,-3.087,5.583,-1.758,5.833,-0.511,6.0,0.265,6.167,0.988,6.333,1.652,6.5,2.251,6.583,2.523,6.75,3.011,6.833,3.225,7.0,3.588,7.083,3.735,7.167,3.859,7.25,3.958,7.333,4.031,7.417,4.079,7.52,4.1,8.25,4.099,8.417,4.053,8.583,3.943,8.75,3.777,8.917,3.562,9.167,3.169,9.667,2.291,9.833,2.028,10.0,1.807,10.167,1.643,10.333,1.55,10.417,1.532,10.5,1.536,10.583,1.56,10.75,1.65,13.6,1.65,13.667,1.668,13.75,1.738,13.833,1.855,14.0,2.175,14.167,2.495,14.25,2.612,14.333,2.682,14.4,2.7,17.06,2.7],"z":[0.0,11.35,8.333,11.346,8.583,11.304,8.833,11.206,9.0,11.098,9.167,10.946,9.333,10.744,9.5,10.485,9.667,10.167,9.833,9.788,10.0,9.355,10.167,8.874,10.5,7.822,10.667,7.284,10.75,6.98,11.167,5.033,11.417,3.911,11.583,3.196,11.833,2.192,12.0,1.577,12.167,1.015,12.333,0.511,12.5,0.073,12.583,-0.119,12.75,-0.446,12.833,-0.578,12.917,-0.689,13.0,-0.778,13.083,-0.843,13.167,-0.884,13.25,-0.9,13.667,-0.907,13.833,-0.978,14.167,-1.222,14.333,-1.293,17.06,-1.3],"yaw":[0.0,0.871,7.62,0.871,7.667,0.84,7.75,0.642,7.833,0.3,8.0,-0.492,8.083,-0.766,8.167,-0.871,8.5,-0.899,8.833,-1.0,9.167,-1.164,9.583,-1.441,10.083,-1.851,10.667,-2.387,10.75,-2.442,14.417,-2.438,14.5,-2.314,14.583,-2.063,14.667,-1.788,14.75,-1.604,14.8,-1.571,17.06,-1.571],"walk":[0.0,0.0,1.833,-0.002,1.917,-0.021,2.0,-0.06,2.167,-0.199,2.333,-0.412,2.5,-0.694,2.667,-1.042,2.833,-1.449,3.0,-1.911,3.167,-2.423,3.417,-3.273,3.667,-4.206,3.917,-5.207,4.25,-6.617,5.083,-10.268,5.417,-11.674,5.667,-12.672,5.833,-13.3,6.083,-14.175,6.25,-14.706,6.417,-15.19,6.583,-15.621,6.75,-15.994,6.917,-16.304,7.083,-16.547,7.25,-16.718,7.333,-16.774,7.5,-16.826,8.333,-16.836,8.583,-16.92,8.833,-17.084,9.083,-17.319,9.333,-17.615,9.583,-17.965,9.917,-18.496,10.333,-19.235,10.667,-19.859,10.75,-20.06,11.167,-21.549,11.417,-22.408,11.667,-23.218,11.917,-23.962,12.083,-24.413,12.25,-24.821,12.417,-25.182,12.583,-25.49,12.75,-25.74,12.917,-25.926,13.083,-26.043,13.25,-26.087,13.667,-26.081,13.833,-26.015,14.167,-25.789,14.333,-25.723,17.06,-25.717],"crouch":[0.0,0.12,13.4,0.12,13.5,0.0,14.8,0.0,15.2,0.04,17.0,0.04],"lean":[0.0,0.28,7.52,0.28,7.62,0.1,8.17,0.28,13.4,0.28,13.5,0.0,14.8,0.0,15.2,0.1,17.0,0.1],"handY":[0.0,0.95,13.4,0.95,13.5,0.85,14.8,0.85,15.2,0.8,17.0,0.8],"reach":[0.0,0.6,7.52,0.6,7.62,0.3,8.17,0.6,13.4,0.6,13.5,0.03,14.8,0.03,15.2,0.05,17.0,0.05],"wave":[0.0,0.0,17.0,0.0],"hold":[0.0,0.0]}},{"prop":"none","lin":1,"ch":{"x":[0.0,-17.9,1.833,-17.898,1.917,-17.873,2.0,-17.821,2.083,-17.743,2.167,-17.64,2.25,-17.513,2.333,-17.362,2.417,-17.188,2.5,-16.992,2.667,-16.538,2.833,-16.005,2.917,-15.712,3.083,-15.075,3.25,-14.376,3.417,-13.621,3.667,-12.4,3.917,-11.092,4.25,-9.249,4.75,-6.381,5.083,-4.476,5.333,-3.087,5.583,-1.758,5.833,-0.511,6.0,0.265,6.167,0.988,6.333,1.652,6.5,2.251,6.583,2.523,6.75,3.011,6.833,3.225,7.0,3.588,7.083,3.735,7.167,3.859,7.25,3.958,7.333,4.031,7.417,4.079,7.52,4.1,8.25,4.098,8.333,4.069,8.417,4.006,8.5,3.912,8.583,3.788,8.667,3.635,8.75,3.455,8.833,3.249,8.917,3.02,9.083,2.5,9.25,1.915,9.75,0.031,9.833,-0.262,10.0,-0.793,10.083,-1.023,10.167,-1.225,10.25,-1.396,10.333,-1.532,10.417,-1.631,10.5,-1.691,10.583,-1.711,10.75,-1.65,13.6,-1.65,13.667,-1.668,13.75,-1.738,13.833,-1.855,14.0,-2.175,14.167,-2.495,14.25,-2.612,14.333,-2.682,14.4,-2.7,17.06,-2.7],"z":[0.0,14.65,8.333,14.646,8.583,14.6,8.75,14.53,8.917,14.412,9.083,14.228,9.167,14.105,9.25,13.959,9.333,13.789,9.417,13.591,9.5,13.366,9.583,13.111,9.667,12.826,9.75,12.51,9.833,12.165,9.917,11.79,10.0,11.387,10.167,10.505,10.333,9.538,10.5,8.514,10.667,7.464,10.75,6.98,11.167,5.033,11.417,3.911,11.583,3.196,11.833,2.192,12.0,1.577,12.167,1.015,12.333,0.511,12.5,0.073,12.583,-0.119,12.75,-0.446,12.833,-0.578,12.917,-0.689,13.0,-0.778,13.083,-0.843,13.167,-0.884,13.25,-0.9,13.667,-0.907,13.833,-0.978,14.167,-1.222,14.333,-1.293,17.06,-1.3],"yaw":[0.0,2.271,7.62,2.271,7.667,2.302,7.75,2.5,7.833,2.841,8.0,3.633,8.083,3.908,8.167,4.012,8.5,3.984,8.833,3.883,9.167,3.719,9.583,3.442,10.083,3.033,10.667,2.496,10.75,2.442,14.417,2.438,14.5,2.314,14.583,2.063,14.667,1.788,14.75,1.604,14.8,1.571,17.06,1.571],"walk":[0.0,0.0,1.833,-0.002,1.917,-0.021,2.0,-0.06,2.167,-0.199,2.333,-0.412,2.5,-0.694,2.667,-1.042,2.833,-1.449,3.0,-1.911,3.167,-2.423,3.417,-3.273,3.667,-4.206,3.917,-5.207,4.25,-6.617,5.083,-10.268,5.417,-11.674,5.667,-12.672,5.833,-13.3,6.083,-14.175,6.25,-14.706,6.417,-15.19,6.583,-15.621,6.75,-15.994,6.917,-16.304,7.083,-16.547,7.25,-16.718,7.333,-16.774,7.5,-16.826,8.25,-16.828,8.333,-16.853,8.417,-16.906,8.5,-16.987,8.583,-17.093,8.667,-17.224,8.75,-17.38,8.917,-17.76,9.0,-17.982,9.167,-18.486,9.333,-19.064,9.417,-19.377,9.583,-20.05,9.75,-20.776,9.917,-21.548,10.167,-22.775,10.5,-24.5,10.667,-25.383,10.75,-25.783,11.167,-27.272,11.417,-28.13,11.667,-28.94,11.833,-29.445,12.083,-30.136,12.25,-30.544,12.417,-30.905,12.583,-31.213,12.75,-31.462,12.917,-31.649,13.083,-31.766,13.25,-31.81,13.667,-31.803,13.833,-31.737,14.167,-31.512,14.333,-31.446,17.06,-31.439],"crouch":[0.0,0.12,13.4,0.12,13.5,0.0,14.8,0.0,15.2,0.04,17.0,0.04],"lean":[0.0,0.28,7.52,0.28,7.62,0.1,8.17,0.28,13.4,0.28,13.5,0.0,14.8,0.0,15.2,0.1,17.0,0.1],"handY":[0.0,0.95,13.4,0.95,13.5,0.85,14.8,0.85,15.2,0.8,17.0,0.8],"reach":[0.0,0.6,7.52,0.6,7.62,0.3,8.17,0.6,13.4,0.6,13.5,0.03,14.8,0.03,15.2,0.05,17.0,0.05],"wave":[0.0,0.0,17.0,0.0],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-2.7,13.85,-2.7,14.6,-0.7,16.8,-0.7],"z":[0.0,4.3,13.85,4.3,14.6,3.75,16.8,3.75],"yaw":[0.0,0.3,6.9,0.3,9.5,0.9,11.6,2.4,13.0,2.4,13.6,1.839,14.6,1.839,14.95,2.957,16.8,2.957],"walk":[0.0,0.0,13.85,0.0,14.6,-2.074,16.8,-2.074],"crouch":[0.0,0.0,14.95,0.0,15.0,0.34,16.4,0.34,16.8,0.0],"lean":[0.0,0.0,6.4,0.0,6.9,0.04,12.7,0.04,13.0,0.0,14.95,0.0,15.0,0.26,16.4,0.26,16.8,0.0],"handY":[0.0,0.85,6.4,0.85,6.9,1.5,12.7,1.5,13.0,1.62,14.95,1.62,15.0,0.5,16.4,0.5,16.8,0.85],"reach":[0.0,0.03,6.4,0.03,6.9,0.45,12.7,0.45,13.0,0.25,14.95,0.25,15.0,0.46,16.4,0.46,16.8,0.03],"wave":[0.0,0.0,6.4,0.0,6.9,1.0,12.7,1.0,13.0,0.0,14.95,0.0,15.0,0.2,16.4,0.2,16.8,0.0],"hold":[0.0,0.0]}},{"prop":"tablet","lin":0,"ch":{"x":[0.0,-3.6,13.95,-3.6,15.0,-1.6,17.0,-1.6],"z":[0.0,2.4,13.95,2.4,15.0,0.3,17.0,0.3],"yaw":[0.0,2.071,13.4,2.071,13.7,2.381,15.0,2.381,15.35,1.571,17.0,1.571],"walk":[0.0,0.0,13.95,0.0,15.0,-2.9,17.0,-2.9],"crouch":[0.0,0.0,13.4,0.0],"lean":[0.0,0.06,15.35,0.06,15.4,0.24,16.6,0.24,17.0,0.06],"handY":[0.0,1.12,15.35,1.12,15.4,1.08],"reach":[0.0,0.32,15.35,0.32,15.4,0.36],"wave":[0.0,0.0,13.4,0.0],"hold":[0.0,1.0,13.4,1.0]}}],"result":"dnf","mix":false},"console":{"dir":"in","extra":3.6,"len":12.3,"label":"CONSOLATION CREW","actors":[{"prop":"none","lin":0,"ch":{"x":[0.0,2.2,11.8,2.2],"z":[0.0,5.0,11.8,5.0],"yaw":[0.0,-1.221,11.8,-1.221],"walk":[0.0,0.0,11.8,0.0],"crouch":[0.0,0.0,9.0,0.0,9.5,0.04,10.9,0.04,11.2,0.0,11.8,0.04],"lean":[0.0,0.0,9.0,0.0,9.5,0.1,10.9,0.1,11.2,0.0,11.8,0.1],"handY":[0.0,0.85,4.6,0.85,5.0,1.28,9.0,1.28,9.5,0.8,10.9,0.8,11.2,1.28,11.8,0.8],"reach":[0.0,0.03,4.6,0.03,5.0,0.3,9.0,0.3,9.5,0.05,10.9,0.05,11.2,0.3,11.8,0.05],"wave":[0.0,0.0,4.6,0.0,5.0,0.35,9.0,0.35,9.5,0.0,10.9,0.0,11.2,0.35,11.8,0.0],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-2.2,11.8,-2.2],"z":[0.0,5.0,11.8,5.0],"yaw":[0.0,1.221,11.8,1.221],"walk":[0.0,0.0,11.8,0.0],"crouch":[0.0,0.0,9.0,0.0,9.5,0.04,10.9,0.04,11.2,0.0,11.8,0.04],"lean":[0.0,0.0,9.0,0.0,9.5,0.1,10.9,0.1,11.2,0.0,11.8,0.1],"handY":[0.0,0.85,4.6,0.85,5.0,1.28,9.0,1.28,9.5,0.8,10.9,0.8,11.2,1.28,11.8,0.8],"reach":[0.0,0.03,4.6,0.03,5.0,0.3,9.0,0.3,9.5,0.05,10.9,0.05,11.2,0.3,11.8,0.05],"wave":[0.0,0.0,4.6,0.0,5.0,0.35,9.0,0.35,9.5,0.0,10.9,0.0,11.2,0.35,11.8,0.0],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,3.6,9.35,3.6,10.2,1.55,12.2,1.55],"z":[0.0,1.4,9.35,1.4,10.2,0.45,12.2,0.45],"yaw":[0.0,-1.571,9.0,-1.571,9.1,-2.005,10.2,-2.005,10.55,-1.571,12.2,-1.571],"walk":[0.0,0.0,9.35,0.0,10.2,-2.259,12.2,-2.259],"crouch":[0.0,0.0,10.55,0.0,10.7,0.05,11.9,0.05,12.2,0.04],"lean":[0.0,0.0,10.55,0.0,10.7,0.36,11.9,0.36,12.2,0.1],"handY":[0.0,0.85,10.55,0.85,10.7,1.02,11.9,1.02,12.2,0.8],"reach":[0.0,0.03,10.55,0.03,10.7,0.58,11.9,0.58,12.2,0.05],"wave":[0.0,0.0,12.2,0.0],"hold":[0.0,0.0]}},{"prop":"tablet","lin":0,"ch":{"x":[0.0,-3.6,9.25,-3.6,10.3,-1.6,12.2,-1.6],"z":[0.0,-2.2,9.25,-2.2,10.3,0.1,12.2,0.1],"yaw":[0.0,1.571,9.0,0.716,10.3,0.716,10.65,1.571,12.2,1.571],"walk":[0.0,0.0,9.25,0.0,10.3,-3.048,12.2,-3.048],"crouch":[0.0,0.0,9.0,0.0],"lean":[0.0,0.06,10.65,0.06,10.8,0.3,11.9,0.3,12.2,0.06],"handY":[0.0,1.12,10.65,1.12,10.8,0.98,11.9,0.98,12.2,1.12],"reach":[0.0,0.32,10.65,0.32,10.8,0.3,11.9,0.3,12.2,0.32],"wave":[0.0,0.0,9.0,0.0],"hold":[0.0,1.0,9.0,1.0]}}],"result":"finish","mix":false},"coldstart":{"dir":"out","extra":2.9,"len":13.459,"label":"COLD START","actors":[{"prop":"none","lin":0,"ch":{"x":[0.0,2.12,0.59,2.12,1.13,1.44,4.02,1.44,4.67,2.12],"z":[0.0,-1.85,4.67,-1.85],"yaw":[0.0,-1.571,4.67,-1.571],"walk":[0.0,0.0,0.59,0.0,1.13,-0.68,4.02,-0.68,4.67,-0.0],"crouch":[0.0,0.0,1.5,0.0,1.766,0.023,2.032,0.141,2.299,0.243,2.565,0.25,2.831,0.25,3.097,0.237,3.364,0.099,3.63,0.0,4.02,0.0],"lean":[0.0,0.0,1.13,0.0,1.5,0.028,1.766,0.071,2.032,0.294,2.299,0.487,2.565,0.5,2.831,0.5,3.097,0.476,3.364,0.215,3.63,0.028,4.02,0.0],"handY":[0.0,0.85,1.13,0.85,1.5,0.865,1.766,0.865,2.032,0.769,2.299,0.655,2.565,0.65,3.097,0.65,3.364,0.755,3.63,0.865,4.02,0.85],"reach":[0.0,0.03,1.13,0.03,1.5,0.12,1.766,0.12,2.032,0.348,2.299,0.619,2.565,0.63,3.097,0.63,3.364,0.487,3.63,0.12,4.02,0.03],"wave":[0.0,0.0,4.02,0.0],"hold":[0.0,0.0],"nod":[0.0,0.0,1.5,0.0,1.766,0.07,2.032,0.14,2.831,0.14,3.097,0.116,3.364,0.043,3.63,0.0,4.02,0.0],"turn":[0.0,0.0,1.5,0.0,1.766,0.035,2.032,0.07,2.831,0.07,3.097,0.058,3.364,0.021,3.63,0.0,4.02,0.0],"transfer":[0.0,0.0,1.5,0.0,1.766,0.004,2.032,0.024,2.299,0.042,2.565,0.043,2.831,0.043,3.097,0.041,3.364,0.017,3.63,0.0,4.02,0.0],"grip":[0.0,0.0,1.13,0.0,1.5,0.18,1.766,0.181,2.032,0.515,2.299,0.913,2.565,0.93,3.097,0.93,3.364,0.763,3.63,0.18,4.02,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-2.12,0.85,-2.12,1.39,-1.44,3.93,-1.44,4.58,-2.12],"z":[0.0,-1.45,4.58,-1.45],"yaw":[0.0,1.571,4.58,1.571],"walk":[0.0,0.0,0.85,0.0,1.39,-0.68,3.93,-0.68,4.58,0.0],"crouch":[0.0,0.0,1.76,0.0,1.983,0.013,2.205,0.078,2.427,0.135,2.65,0.139,2.873,0.139,3.095,0.132,3.318,0.055,3.54,0.0,3.93,0.0],"lean":[0.0,0.0,1.39,0.0,1.76,0.028,1.983,0.055,2.205,0.198,2.427,0.322,2.65,0.33,2.873,0.33,3.095,0.314,3.318,0.148,3.54,0.028,3.93,0.0],"handY":[0.0,0.85,1.39,0.85,1.76,0.865,1.983,0.865,2.205,0.818,2.427,0.762,2.65,0.76,3.095,0.76,3.318,0.783,3.54,0.865,3.93,0.85],"reach":[0.0,0.03,1.39,0.03,1.76,0.12,1.983,0.12,2.205,0.276,2.427,0.4,2.65,0.47,2.873,0.535,3.095,0.47,3.318,0.353,3.54,0.12,3.93,0.03],"wave":[0.0,0.0,3.93,0.0],"hold":[0.0,0.0],"nod":[0.0,0.0,1.76,0.0,1.983,0.055,2.205,0.11,2.873,0.11,3.095,0.091,3.318,0.034,3.54,0.0,3.93,0.0],"turn":[0.0,-0.0,1.76,-0.0,1.983,-0.06,2.205,-0.12,2.873,-0.12,3.095,-0.099,3.318,-0.037,3.54,-0.0,3.93,-0.0],"transfer":[0.0,-0.0,1.76,-0.0,1.983,-0.002,2.205,-0.012,2.427,-0.021,2.65,-0.022,2.873,-0.022,3.095,-0.021,3.318,-0.009,3.54,-0.0,3.93,-0.0],"grip":[0.0,0.0,1.39,0.0,1.76,0.18,1.983,0.181,2.205,0.528,2.427,0.942,2.65,0.96,3.095,0.96,3.318,0.786,3.54,0.18,3.93,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,2.12,0.68,2.12,1.22,1.44,4.25,1.44,4.9,2.12],"z":[0.0,0.24,4.9,0.24],"yaw":[0.0,-1.571,4.9,-1.571],"walk":[0.0,0.0,0.68,-0.0,1.22,-0.68,4.25,-0.68,4.9,0.0],"crouch":[0.0,0.0,1.59,0.0,1.874,0.001,2.157,0.007,2.441,0.012,3.009,0.012,3.292,0.011,3.576,0.005,3.86,0.0,4.25,0.0],"lean":[0.0,0.0,1.22,0.0,1.59,0.028,1.874,0.028,2.157,0.029,2.441,0.03,3.292,0.03,3.576,0.029,3.86,0.028,4.25,0.0],"handY":[0.0,0.85,1.22,0.85,1.59,0.865,1.874,0.866,2.157,1.184,2.441,1.564,2.725,1.58,3.292,1.58,3.576,1.421,3.86,0.865,4.25,0.85],"reach":[0.0,0.03,1.22,0.03,1.59,0.12,1.874,0.12,2.157,0.111,2.441,0.1,3.292,0.1,3.576,0.104,3.86,0.12,4.25,0.03],"wave":[0.0,0.0,4.25,0.0],"hold":[0.0,0.0],"nod":[0.0,0.0,1.59,0.0,1.874,0.05,2.157,0.1,3.009,0.1,3.292,0.083,3.576,0.031,3.86,0.0,4.25,0.0],"turn":[0.0,0.0,1.59,0.0,1.874,0.125,2.157,0.25,3.009,0.25,3.292,0.207,3.576,0.077,3.86,0.0,4.25,0.0],"transfer":[0.0,0.0,1.59,0.0,1.874,0.002,2.157,0.014,2.441,0.023,2.725,0.024,3.009,0.024,3.292,0.023,3.576,0.01,3.86,0.0,4.25,0.0],"grip":[0.0,0.0,1.22,0.0,1.59,0.18,1.874,0.18,2.157,0.35,2.441,0.551,2.725,0.56,3.292,0.56,3.576,0.475,3.86,0.18,4.25,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-2.12,0.98,-2.12,1.52,-1.44,3.9,-1.44,4.55,-2.12],"z":[0.0,2.44,4.55,2.44],"yaw":[0.0,1.571,4.55,1.571],"walk":[0.0,0.0,0.98,-0.0,1.52,-0.68,3.9,-0.68,4.55,0.0],"crouch":[0.0,0.0,1.89,0.0,2.093,0.003,2.295,0.017,2.497,0.03,2.7,0.031,2.903,0.031,3.105,0.029,3.307,0.012,3.51,0.0,3.9,0.0],"lean":[0.0,0.0,1.52,0.0,1.89,0.028,2.093,0.034,2.295,0.063,2.497,0.088,2.7,0.09,2.903,0.09,3.105,0.087,3.307,0.053,3.51,0.028,3.9,0.0],"handY":[0.0,0.85,1.52,0.85,1.89,0.865,2.093,0.866,2.295,1.117,2.497,1.417,2.7,1.43,3.105,1.43,3.307,1.304,3.51,0.865,3.9,0.85],"reach":[0.0,0.03,1.52,0.03,1.89,0.12,2.093,0.12,2.295,0.214,2.497,0.325,2.7,0.33,3.105,0.33,3.307,0.283,3.51,0.12,3.9,0.03],"wave":[0.0,0.0,3.9,0.0],"hold":[0.0,0.0],"nod":[0.0,-0.0,1.89,-0.0,2.093,-0.025,2.295,-0.05,2.903,-0.05,3.105,-0.041,3.307,-0.015,3.51,-0.0,3.9,-0.0],"turn":[0.0,-0.0,1.89,-0.0,2.093,-0.26,2.295,-0.52,2.497,-0.383,2.7,-0.52,2.903,-0.66,3.105,-0.43,3.307,-0.126,3.51,-0.0,3.9,-0.0],"transfer":[0.0,-0.0,1.89,-0.0,2.093,-0.006,2.295,-0.037,2.497,-0.063,2.7,-0.065,2.903,-0.065,3.105,-0.062,3.307,-0.026,3.51,-0.0,3.9,-0.0],"grip":[0.0,0.0,1.52,0.0,1.89,0.18,2.093,0.18,2.295,0.171,2.497,0.16,3.105,0.16,3.307,0.164,3.51,0.18,3.9,0.0]}}],"mix":false},"practice":{"dir":"in","extra":4.6,"len":13.3,"label":"PRACTICE RETURN","actors":[{"prop":"none","lin":0,"ch":{"x":[0.0,2.12,8.54,2.12,9.08,1.44,11.97,1.44,12.62,2.12],"z":[0.0,1.7,12.62,1.7],"yaw":[0.0,-1.571,12.62,-1.571],"walk":[0.0,0.0,8.54,0.0,9.08,-0.68,11.97,-0.68,12.62,-0.0],"crouch":[0.0,0.0,9.45,0.0,9.716,0.026,9.983,0.159,10.249,0.274,10.515,0.282,10.781,0.282,11.048,0.267,11.314,0.112,11.58,0.0,11.97,0.0],"lean":[0.0,0.0,9.08,0.0,9.45,0.028,9.716,0.08,9.983,0.351,10.249,0.584,10.515,0.6,10.781,0.6,11.048,0.57,11.314,0.255,11.58,0.028,11.97,0.0],"handY":[0.0,0.85,9.08,0.85,9.45,0.865,9.716,0.865,9.983,0.684,10.249,0.515,10.515,0.507,10.781,0.507,11.048,0.521,11.314,0.699,11.58,0.865,11.97,0.85],"reach":[0.0,0.03,9.08,0.03,9.45,0.12,9.716,0.12,9.983,0.316,10.249,0.553,10.515,0.563,10.781,0.563,11.048,0.561,11.314,0.419,11.58,0.12,11.97,0.03],"wave":[0.0,0.0,11.97,0.0],"hold":[0.0,0.0],"nod":[0.0,0.0,9.45,0.0,9.716,0.13,9.983,0.26,10.781,0.26,11.048,0.215,11.314,0.08,11.58,0.0,11.97,0.0],"turn":[0.0,0.0,9.45,0.0,9.716,0.085,9.983,0.17,10.781,0.17,11.048,0.141,11.314,0.052,11.58,0.0,11.97,0.0],"transfer":[0.0,0.0,9.45,0.0,9.716,0.006,9.983,0.037,10.249,0.063,10.515,0.065,10.781,0.065,11.048,0.062,11.314,0.026,11.58,0.0,11.97,0.0],"grip":[0.0,0.0,9.08,0.0,9.45,0.18,9.716,0.18,9.983,0.412,10.249,0.688,10.515,0.7,11.048,0.7,11.314,0.584,11.58,0.18,11.97,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-2.12,8.8,-2.12,9.34,-1.44,11.88,-1.44,12.53,-2.12],"z":[0.0,-1.72,12.53,-1.72],"yaw":[0.0,1.571,12.53,1.571],"walk":[0.0,0.0,8.8,0.0,9.34,-0.68,11.88,-0.68,12.53,0.0],"crouch":[0.0,0.0,9.71,0.0,9.933,0.037,10.155,0.23,10.377,0.396,10.6,0.407,10.822,0.407,11.045,0.386,11.268,0.162,11.49,0.0,11.88,0.0],"lean":[0.0,0.0,9.34,0.0,9.71,0.028,9.933,0.064,10.155,0.255,10.377,0.419,10.6,0.43,10.822,0.43,11.045,0.409,11.268,0.188,11.49,0.028,11.88,0.0],"handY":[0.0,0.85,9.34,0.85,9.71,0.865,9.933,0.865,10.155,0.653,10.377,0.401,10.6,0.39,10.822,0.39,11.045,0.414,11.268,0.659,11.49,0.865,11.88,0.85],"reach":[0.0,0.03,9.34,0.03,9.71,0.12,9.933,0.12,10.155,0.303,10.377,0.521,10.6,0.53,10.822,0.53,11.045,0.525,11.268,0.382,11.49,0.12,11.88,0.03],"wave":[0.0,0.0,11.88,0.0],"hold":[0.0,0.0],"nod":[0.0,0.0,9.71,0.0,9.933,0.125,10.155,0.25,10.822,0.25,11.045,0.207,11.268,0.077,11.49,0.0,11.88,0.0],"turn":[0.0,-0.0,9.71,-0.0,9.933,-0.075,10.155,-0.15,10.822,-0.15,11.045,-0.124,11.268,-0.046,11.49,-0.0,11.88,-0.0],"transfer":[0.0,-0.0,9.71,-0.0,9.933,-0.004,10.155,-0.027,10.377,-0.046,10.6,-0.047,10.822,-0.047,11.045,-0.045,11.268,-0.019,11.49,-0.0,11.88,-0.0],"grip":[0.0,0.0,9.34,0.0,9.71,0.18,9.933,0.18,10.155,0.359,10.377,0.571,10.6,0.58,11.045,0.58,11.268,0.491,11.49,0.18,11.88,0.0]}},{"prop":"tablet","lin":0,"ch":{"x":[0.0,-2.12,8.63,-2.12,9.17,-1.44,12.2,-1.44,12.85,-2.12],"z":[0.0,0.35,12.85,0.35],"yaw":[0.0,1.571,12.85,1.571],"walk":[0.0,0.0,8.63,-0.0,9.17,-0.68,12.2,-0.68,12.85,0.0],"crouch":[0.0,0.0,9.54,0.0,9.824,0.001,10.108,0.006,10.391,0.01,10.959,0.01,11.243,0.009,11.526,0.004,11.81,0.0,12.2,0.0],"lean":[0.0,0.06,9.17,0.06,9.54,0.028,9.824,0.034,10.108,0.063,10.391,0.088,10.675,0.09,10.959,0.09,11.243,0.087,11.526,0.053,11.81,0.028,12.2,0.06],"handY":[0.0,1.12,9.17,1.12,9.54,0.865,9.824,0.865,10.108,1.019,10.391,1.202,10.675,1.21,11.243,1.21,11.526,1.133,11.81,0.865,12.2,1.12],"reach":[0.0,0.32,9.17,0.32,9.54,0.12,9.824,0.12,10.108,0.245,10.391,0.394,10.675,0.4,11.243,0.4,11.526,0.338,11.81,0.12,12.2,0.32],"wave":[0.0,0.0,12.2,0.0],"hold":[0.0,1.0,12.2,1.0],"nod":[0.0,0.0,9.54,0.0,9.824,0.195,10.108,0.39,10.959,0.39,11.243,0.322,11.526,0.119,11.81,0.0,12.2,0.0],"turn":[0.0,-0.0,9.54,-0.0,9.824,-0.045,10.108,-0.09,10.959,-0.09,11.243,-0.074,11.526,-0.028,11.81,-0.0,12.2,-0.0],"transfer":[0.0,-0.0,9.54,-0.0,9.824,-0.003,10.108,-0.017,10.391,-0.029,10.675,-0.03,10.959,-0.03,11.243,-0.028,11.526,-0.012,11.81,-0.0,12.2,-0.0],"grip":[0.0,0.0,9.17,0.0,9.54,0.18,9.824,0.18,10.108,0.341,10.391,0.532,10.675,0.54,11.243,0.54,11.526,0.46,11.81,0.18,12.2,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,2.12,8.93,2.12,9.47,1.44,11.85,1.44,12.5,2.12],"z":[0.0,-1.6,12.5,-1.6],"yaw":[0.0,-1.571,12.5,-1.571],"walk":[0.0,0.0,8.93,-0.0,9.47,-0.68,11.85,-0.68,12.5,0.0],"crouch":[0.0,0.0,9.84,0.0,10.043,0.007,10.245,0.041,10.448,0.071,10.65,0.073,10.852,0.073,11.055,0.069,11.257,0.029,11.46,0.0,11.85,0.0],"lean":[0.0,0.0,9.47,0.0,9.84,0.028,10.043,0.041,10.245,0.108,10.448,0.166,10.65,0.17,10.852,0.17,11.055,0.163,11.257,0.084,11.46,0.028,11.85,0.0],"handY":[0.0,0.85,9.47,0.85,9.84,0.865,10.043,0.865,10.245,0.979,10.448,1.114,10.65,1.12,11.055,1.12,11.257,1.063,11.46,0.865,11.85,0.85],"reach":[0.0,0.03,9.47,0.03,9.84,0.12,10.043,0.12,10.245,0.232,10.448,0.364,10.65,0.37,11.055,0.37,11.257,0.314,11.46,0.12,11.85,0.03],"wave":[0.0,0.0,11.85,0.0],"hold":[0.0,0.0],"nod":[0.0,0.0,9.84,0.0,10.043,0.155,10.245,0.31,10.852,0.31,11.055,0.256,11.257,0.095,11.46,0.0,11.85,0.0],"turn":[0.0,0.0,9.84,0.0,10.043,0.12,10.245,0.24,10.852,0.24,11.055,0.198,11.257,0.073,11.46,0.0,11.85,0.0],"transfer":[0.0,0.0,9.84,0.0,10.043,0.003,10.245,0.017,10.448,0.029,10.65,0.03,10.852,0.03,11.055,0.028,11.257,0.012,11.46,0.0,11.85,0.0],"grip":[0.0,0.0,9.47,0.0,9.84,0.18,10.043,0.18,10.245,0.318,10.448,0.483,10.65,0.49,11.055,0.49,11.257,0.421,11.46,0.18,11.85,0.0]}}],"mix":false},"qualifying":{"dir":"out","extra":2.9,"len":13.459,"label":"QUALIFYING RELEASE","actors":[{"prop":"none","lin":0,"ch":{"x":[0.0,2.12,0.59,2.12,1.13,1.44,4.02,1.44,4.67,2.12],"z":[0.0,0.12,4.67,0.12],"yaw":[0.0,-1.571,4.67,-1.571],"walk":[0.0,0.0,0.59,0.0,1.13,-0.68,4.02,-0.68,4.67,-0.0],"crouch":[0.0,0.0,1.5,0.0,1.766,0.001,2.032,0.007,2.299,0.013,2.831,0.013,3.097,0.012,3.364,0.005,3.63,0.0,4.02,0.0],"lean":[0.0,0.0,1.13,0.0,1.5,0.028,1.766,0.033,2.032,0.057,2.299,0.079,2.565,0.08,2.831,0.08,3.097,0.077,3.364,0.049,3.63,0.028,4.02,0.0],"handY":[0.0,0.85,1.13,0.85,1.5,0.865,1.766,0.866,2.032,1.144,2.299,1.476,2.565,1.49,3.097,1.49,3.364,1.351,3.63,0.865,4.02,0.85],"reach":[0.0,0.03,1.13,0.03,1.5,0.12,1.766,0.12,2.032,0.174,2.299,0.237,2.565,0.24,3.097,0.24,3.364,0.213,3.63,0.12,4.02,0.03],"wave":[0.0,0.0,4.02,0.0],"hold":[0.0,0.0],"nod":[0.0,0.0,1.5,0.0,1.766,0.085,2.032,0.17,2.831,0.17,3.097,0.141,3.364,0.052,3.63,0.0,4.02,0.0],"turn":[0.0,0.0,1.5,0.0,1.766,0.095,2.032,0.19,2.831,0.19,3.097,0.157,3.364,0.058,3.63,0.0,4.02,0.0],"transfer":[0.0,0.0,1.5,0.0,1.766,0.002,2.032,0.011,2.299,0.019,2.565,0.02,2.831,0.02,3.097,0.019,3.364,0.008,3.63,0.0,4.02,0.0],"grip":[0.0,0.0,1.13,0.0,1.5,0.18,1.766,0.18,2.032,0.408,2.299,0.679,2.565,0.69,3.097,0.69,3.364,0.576,3.63,0.18,4.02,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-2.12,0.85,-2.12,1.39,-1.44,3.93,-1.44,4.58,-2.12],"z":[0.0,2.65,4.58,2.65],"yaw":[0.0,1.571,4.58,1.571],"walk":[0.0,0.0,0.85,0.0,1.39,-0.68,3.93,-0.68,4.58,0.0],"crouch":[0.0,0.0,1.76,0.0,1.983,0.002,2.205,0.014,2.427,0.024,2.65,0.025,2.873,0.025,3.095,0.024,3.318,0.01,3.54,0.0,3.93,0.0],"lean":[0.0,0.0,1.39,0.0,1.76,0.028,1.983,0.03,2.205,0.04,2.427,0.049,2.65,0.05,2.873,0.05,3.095,0.049,3.318,0.037,3.54,0.028,3.93,0.0],"handY":[0.0,0.85,1.39,0.85,1.76,0.865,1.983,0.866,2.205,1.3,2.427,1.818,2.65,1.84,3.095,1.84,3.318,1.623,3.54,0.865,3.93,0.85],"reach":[0.0,0.03,1.39,0.03,1.76,0.12,1.983,0.12,2.205,0.16,2.427,0.208,2.65,0.21,3.095,0.21,3.318,0.19,3.54,0.12,3.93,0.03],"wave":[0.0,0.0,3.93,0.0],"hold":[0.0,0.0],"nod":[0.0,-0.0,1.76,-0.0,1.983,-0.02,2.205,-0.04,2.873,-0.04,3.095,-0.033,3.318,-0.012,3.54,-0.0,3.93,-0.0],"turn":[0.0,-0.0,1.76,-0.0,1.983,-0.175,2.205,-0.35,2.873,-0.35,3.095,-0.289,3.318,-0.107,3.54,-0.0,3.93,-0.0],"transfer":[0.0,-0.0,1.76,-0.0,1.983,-0.005,2.205,-0.033,2.427,-0.056,2.65,-0.058,2.873,-0.058,3.095,-0.055,3.318,-0.023,3.54,-0.0,3.93,-0.0],"grip":[0.0,0.0,1.39,0.0,1.76,0.18,1.983,0.18,2.205,0.341,2.427,0.532,2.65,0.54,3.095,0.54,3.318,0.46,3.54,0.18,3.93,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-2.12,0.68,-2.12,1.22,-1.44,4.25,-1.44,4.9,-2.12],"z":[0.0,-1.74,4.9,-1.74],"yaw":[0.0,1.571,4.9,1.571],"walk":[0.0,0.0,0.68,-0.0,1.22,-0.68,4.25,-0.68,4.9,0.0],"crouch":[0.0,0.0,1.59,0.0,1.874,0.015,2.157,0.096,2.441,0.165,2.725,0.17,3.009,0.17,3.292,0.161,3.576,0.068,3.86,0.0,4.25,0.0],"lean":[0.0,0.0,1.22,0.0,1.59,0.028,1.874,0.05,2.157,0.165,2.441,0.263,2.725,0.27,3.009,0.27,3.292,0.257,3.576,0.124,3.86,0.028,4.25,0.0],"handY":[0.0,0.85,1.22,0.85,1.59,0.865,1.874,0.865,2.157,0.849,2.441,0.831,2.725,0.83,3.292,0.83,3.576,0.838,3.86,0.865,4.25,0.85],"reach":[0.0,0.03,1.22,0.03,1.59,0.12,1.874,0.12,2.157,0.281,2.441,0.472,2.725,0.48,3.292,0.48,3.576,0.4,3.86,0.12,4.25,0.03],"wave":[0.0,0.0,4.25,0.0],"hold":[0.0,0.0],"nod":[0.0,0.0,1.59,0.0,1.874,0.065,2.157,0.13,3.009,0.13,3.292,0.108,3.576,0.04,3.86,0.0,4.25,0.0],"turn":[0.0,-0.0,1.59,-0.0,1.874,-0.095,2.157,-0.19,3.009,-0.19,3.292,-0.157,3.576,-0.058,3.86,-0.0,4.25,-0.0],"transfer":[0.0,-0.0,1.59,-0.0,1.874,-0.004,2.157,-0.028,2.441,-0.048,2.725,-0.049,3.009,-0.049,3.292,-0.046,3.576,-0.019,3.86,-0.0,4.25,-0.0],"grip":[0.0,0.0,1.22,0.0,1.59,0.18,1.874,0.181,2.157,0.47,2.441,0.815,2.725,0.83,3.292,0.83,3.576,0.685,3.86,0.18,4.25,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,2.12,0.98,2.12,1.52,1.44,3.9,1.44,4.55,2.12],"z":[0.0,1.84,4.55,1.84],"yaw":[0.0,-1.571,4.55,-1.571],"walk":[0.0,0.0,0.98,-0.0,1.52,-0.68,3.9,-0.68,4.55,0.0],"crouch":[0.0,0.0,1.89,0.0,2.093,0.003,2.295,0.017,2.497,0.03,2.7,0.031,2.903,0.031,3.105,0.029,3.307,0.012,3.51,0.0,3.9,0.0],"lean":[0.0,0.0,1.52,0.0,1.89,0.028,2.093,0.034,2.295,0.063,2.497,0.088,2.7,0.09,2.903,0.09,3.105,0.087,3.307,0.053,3.51,0.028,3.9,0.0],"handY":[0.0,0.85,1.52,0.85,1.89,0.865,2.093,0.866,2.295,1.117,2.497,1.417,2.7,1.43,3.105,1.43,3.307,1.304,3.51,0.865,3.9,0.85],"reach":[0.0,0.03,1.52,0.03,1.89,0.12,2.093,0.12,2.295,0.214,2.497,0.325,2.7,0.33,3.105,0.33,3.307,0.283,3.51,0.12,3.9,0.03],"wave":[0.0,0.0,3.9,0.0],"hold":[0.0,0.0],"nod":[0.0,-0.0,1.89,-0.0,2.093,-0.025,2.295,-0.05,2.903,-0.05,3.105,-0.041,3.307,-0.015,3.51,-0.0,3.9,-0.0],"turn":[0.0,0.0,1.89,0.0,2.093,0.26,2.295,0.52,2.497,0.383,2.7,0.52,2.903,0.66,3.105,0.43,3.307,0.126,3.51,0.0,3.9,0.0],"transfer":[0.0,0.0,1.89,0.0,2.093,0.006,2.295,0.037,2.497,0.063,2.7,0.065,2.903,0.065,3.105,0.062,3.307,0.026,3.51,0.0,3.9,0.0],"grip":[0.0,0.0,1.52,0.0,1.89,0.18,2.093,0.18,2.295,0.171,2.497,0.16,3.105,0.16,3.307,0.164,3.51,0.18,3.9,0.0]}}],"mix":false},"wingtrim":{"dir":"out","extra":2.9,"len":13.459,"label":"FRONT WING TRIM","actors":[{"prop":"gun","lin":0,"ch":{"x":[0.0,2.12,0.59,2.12,1.13,1.44,4.02,1.44,4.67,2.12],"z":[0.0,2.59,4.67,2.59],"yaw":[0.0,-1.571,4.67,-1.571],"walk":[0.0,0.0,0.59,0.0,1.13,-0.68,4.02,-0.68,4.67,-0.0],"crouch":[0.0,0.0,1.5,0.0,1.766,0.028,2.032,0.175,2.299,0.301,2.565,0.31,2.831,0.31,3.097,0.294,3.364,0.123,3.63,0.0,4.02,0.0],"lean":[0.0,0.0,1.13,0.0,1.5,0.028,1.766,0.083,2.032,0.368,2.299,0.613,2.565,0.63,2.831,0.63,3.097,0.599,3.364,0.267,3.63,0.028,4.02,0.0],"handY":[0.0,0.97,1.13,0.97,1.5,0.865,1.766,0.865,2.032,0.657,2.299,0.487,2.565,0.479,2.831,0.479,3.097,0.494,3.364,0.69,3.63,0.865,4.02,0.97],"reach":[0.0,0.29,1.13,0.29,1.5,0.12,1.766,0.12,2.032,0.334,2.299,0.592,2.565,0.604,2.831,0.604,3.097,0.6,3.364,0.437,3.63,0.12,4.02,0.29],"wave":[0.0,0.0,4.02,0.0],"hold":[0.0,1.0,4.02,1.0],"nod":[0.0,0.0,1.5,0.0,1.766,0.11,2.032,0.22,2.831,0.22,3.097,0.182,3.364,0.067,3.63,0.0,4.02,0.0],"turn":[0.0,0.0,1.5,0.0,1.766,0.045,2.032,0.09,2.831,0.09,3.097,0.074,3.364,0.028,3.63,0.0,4.02,0.0],"transfer":[0.0,0.0,1.5,0.0,1.766,0.005,2.032,0.028,2.299,0.049,2.565,0.05,2.831,0.05,3.097,0.047,3.364,0.02,3.63,0.0,4.02,0.0],"grip":[0.0,0.0,1.13,0.0,1.5,0.18,1.766,0.181,2.032,0.452,2.299,0.776,2.565,0.79,3.097,0.79,3.364,0.654,3.63,0.18,4.02,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-2.12,0.85,-2.12,1.39,-1.44,3.93,-1.44,4.58,-2.12],"z":[0.0,2.59,4.58,2.59],"yaw":[0.0,1.571,4.58,1.571],"walk":[0.0,0.0,0.85,0.0,1.39,-0.68,3.93,-0.68,4.58,0.0],"crouch":[0.0,0.0,1.76,0.0,1.983,0.037,2.205,0.227,2.427,0.392,2.65,0.403,2.873,0.403,3.095,0.382,3.318,0.16,3.54,0.0,3.93,0.0],"lean":[0.0,0.0,1.39,0.0,1.76,0.028,1.983,0.079,2.205,0.345,2.427,0.574,2.65,0.59,2.873,0.59,3.095,0.561,3.318,0.251,3.54,0.028,3.93,0.0],"handY":[0.0,0.85,1.39,0.85,1.76,0.865,1.983,0.865,2.205,0.635,2.427,0.397,2.65,0.385,2.873,0.385,3.095,0.408,3.318,0.658,3.54,0.865,3.93,0.85],"reach":[0.0,0.03,1.39,0.03,1.76,0.12,1.983,0.12,2.205,0.339,2.427,0.598,2.65,0.609,2.873,0.609,3.095,0.606,3.318,0.437,3.54,0.12,3.93,0.03],"wave":[0.0,0.0,3.93,0.0],"hold":[0.0,0.0],"nod":[0.0,0.0,1.76,0.0,1.983,0.08,2.205,0.16,2.873,0.16,3.095,0.132,3.318,0.049,3.54,0.0,3.93,0.0],"turn":[0.0,-0.0,1.76,-0.0,1.983,-0.04,2.205,-0.08,2.873,-0.08,3.095,-0.066,3.318,-0.024,3.54,-0.0,3.93,-0.0],"transfer":[0.0,-0.0,1.76,-0.0,1.983,-0.005,2.205,-0.028,2.427,-0.049,2.65,-0.05,2.873,-0.05,3.095,-0.047,3.318,-0.02,3.54,-0.0,3.93,-0.0],"grip":[0.0,0.0,1.39,0.0,1.76,0.18,1.983,0.181,2.205,0.426,2.427,0.718,2.65,0.73,3.095,0.73,3.318,0.607,3.54,0.18,3.93,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,2.12,0.68,2.12,1.22,1.44,4.25,1.44,4.9,2.12],"z":[0.0,1.35,4.9,1.35],"yaw":[0.0,-1.571,4.9,-1.571],"walk":[0.0,0.0,0.68,-0.0,1.22,-0.68,4.25,-0.68,4.9,0.0],"crouch":[0.0,0.0,1.59,0.0,1.874,0.034,2.157,0.214,2.441,0.369,2.725,0.38,3.009,0.38,3.292,0.36,3.576,0.151,3.86,0.0,4.25,0.0],"lean":[0.0,0.0,1.22,0.0,1.59,0.028,1.874,0.074,2.157,0.311,2.441,0.516,2.725,0.53,3.009,0.53,3.292,0.504,3.576,0.227,3.86,0.028,4.25,0.0],"handY":[0.0,0.85,1.22,0.85,1.59,0.865,1.874,0.865,2.157,0.671,2.441,0.44,2.725,0.43,3.292,0.43,3.576,0.662,3.86,0.865,4.25,0.85],"reach":[0.0,0.03,1.22,0.03,1.59,0.12,1.874,0.12,2.157,0.303,2.441,0.521,2.725,0.53,3.292,0.53,3.576,0.398,3.86,0.12,4.25,0.03],"wave":[0.0,0.0,4.25,0.0],"hold":[0.0,0.0],"nod":[0.0,0.0,1.59,0.0,1.874,0.135,2.157,0.27,3.009,0.27,3.292,0.223,3.576,0.083,3.86,0.0,4.25,0.0],"turn":[0.0,0.0,1.59,0.0,1.874,0.145,2.157,0.29,3.009,0.29,3.292,0.24,3.576,0.089,3.86,0.0,4.25,0.0],"transfer":[0.0,0.0,1.59,0.0,1.874,0.005,2.157,0.032,2.441,0.055,2.725,0.057,3.009,0.057,3.292,0.054,3.576,0.023,3.86,0.0,4.25,0.0],"grip":[0.0,0.0,1.22,0.0,1.59,0.18,1.874,0.18,2.157,0.376,2.441,0.61,2.725,0.62,3.292,0.62,3.576,0.522,3.86,0.18,4.25,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-2.12,0.98,-2.12,1.52,-1.44,3.9,-1.44,4.55,-2.12],"z":[0.0,0.1,4.55,0.1],"yaw":[0.0,1.571,4.55,1.571],"walk":[0.0,0.0,0.98,-0.0,1.52,-0.68,3.9,-0.68,4.55,0.0],"crouch":[0.0,0.0,1.89,0.0,2.093,0.001,2.295,0.007,2.497,0.012,2.903,0.012,3.105,0.011,3.307,0.005,3.51,0.0,3.9,0.0],"lean":[0.0,0.0,1.52,0.0,1.89,0.028,2.093,0.033,2.295,0.057,2.497,0.079,2.7,0.08,2.903,0.08,3.105,0.077,3.307,0.049,3.51,0.028,3.9,0.0],"handY":[0.0,0.85,1.52,0.85,1.89,0.865,2.093,0.865,2.295,0.885,2.497,0.909,2.7,0.91,3.105,0.91,3.307,0.9,3.51,0.865,3.9,0.85],"reach":[0.0,0.03,1.52,0.03,1.89,0.12,2.093,0.12,2.295,0.142,2.497,0.169,2.7,0.17,3.105,0.17,3.307,0.159,3.51,0.12,3.9,0.03],"wave":[0.0,0.0,3.9,0.0],"hold":[0.0,0.0],"nod":[0.0,0.0,1.89,0.0,2.093,0.14,2.295,0.0,2.497,0.28,2.7,0.0,2.903,0.28,3.105,0.0,3.307,0.086,3.51,0.0,3.9,0.0],"turn":[0.0,-0.0,1.89,-0.0,2.093,-0.01,2.295,-0.02,2.903,-0.02,3.105,-0.017,3.307,-0.006,3.51,-0.0,3.9,-0.0],"transfer":[0.0,-0.0,1.89,-0.0,2.093,-0.002,2.295,-0.015,2.497,-0.025,2.7,-0.026,2.903,-0.026,3.105,-0.025,3.307,-0.01,3.51,-0.0,3.9,-0.0],"grip":[0.0,0.0,1.52,0.0,1.89,0.18,2.093,0.18,2.295,0.189,2.497,0.2,3.105,0.2,3.307,0.196,3.51,0.18,3.9,0.0]}}],"mix":false},"repair":{"dir":"in","extra":4.6,"len":13.3,"label":"DAMAGE ASSESSMENT","actors":[{"prop":"none","lin":0,"ch":{"x":[0.0,-2.12,8.54,-2.12,9.08,-1.44,11.97,-1.44,12.62,-2.12],"z":[0.0,0.05,12.62,0.05],"yaw":[0.0,1.571,12.62,1.571],"walk":[0.0,0.0,8.54,0.0,9.08,-0.68,11.97,-0.68,12.62,-0.0],"crouch":[0.0,0.0,9.45,0.0,9.716,0.038,9.983,0.234,10.249,0.402,10.515,0.414,10.781,0.414,11.048,0.393,11.314,0.164,11.58,0.0,11.97,0.0],"lean":[0.0,0.0,9.08,0.0,9.45,0.028,9.716,0.093,9.983,0.43,10.249,0.72,10.515,0.74,10.781,0.74,11.048,0.703,11.314,0.311,11.58,0.028,11.97,0.0],"handY":[0.0,0.85,9.08,0.85,9.45,0.865,9.716,0.864,9.983,0.573,10.249,0.402,10.515,0.392,10.781,0.392,11.048,0.407,11.314,0.632,11.58,0.865,11.97,0.85],"reach":[0.0,0.03,9.08,0.03,9.45,0.12,9.716,0.12,9.983,0.312,10.249,0.583,10.515,0.596,10.781,0.596,11.048,0.589,11.314,0.408,11.58,0.12,11.97,0.03],"wave":[0.0,0.0,11.97,0.0],"hold":[0.0,0.0],"nod":[0.0,0.0,9.45,0.0,9.716,0.155,9.983,0.31,10.781,0.31,11.048,0.256,11.314,0.095,11.58,0.0,11.97,0.0],"turn":[0.0,-0.0,9.45,-0.0,9.716,-0.055,9.983,-0.11,10.781,-0.11,11.048,-0.091,11.314,-0.034,11.58,-0.0,11.97,-0.0],"transfer":[0.0,-0.0,9.45,-0.0,9.716,-0.004,9.983,-0.025,10.249,-0.044,10.515,-0.045,10.781,-0.045,11.048,-0.043,11.314,-0.018,11.58,-0.0,11.97,-0.0],"grip":[0.0,0.0,9.08,0.0,9.45,0.18,9.716,0.18,9.983,0.198,10.249,0.219,10.515,0.22,11.048,0.22,11.314,0.211,11.58,0.18,11.97,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,2.12,8.8,2.12,9.34,1.44,11.88,1.44,12.53,2.12],"z":[0.0,2.56,12.53,2.56],"yaw":[0.0,-1.571,12.53,-1.571],"walk":[0.0,0.0,8.8,0.0,9.34,-0.68,11.88,-0.68,12.53,0.0],"crouch":[0.0,0.0,9.71,0.0,9.933,0.015,10.155,0.09,10.377,0.156,10.6,0.16,10.822,0.16,11.045,0.152,11.268,0.064,11.49,0.0,11.88,0.0],"lean":[0.0,0.0,9.34,0.0,9.71,0.028,9.933,0.046,10.155,0.142,10.377,0.224,10.6,0.23,10.822,0.23,11.045,0.22,11.268,0.108,11.49,0.028,11.88,0.0],"handY":[0.0,0.85,9.34,0.85,9.71,0.865,9.933,0.865,10.155,0.867,10.377,0.87,11.045,0.87,11.268,0.869,11.49,0.865,11.88,0.85],"reach":[0.0,0.03,9.34,0.03,9.71,0.12,9.933,0.12,10.155,0.249,10.377,0.403,10.6,0.41,11.045,0.41,11.268,0.345,11.49,0.12,11.88,0.03],"wave":[0.0,0.0,11.88,0.0],"hold":[0.0,0.0],"nod":[0.0,0.0,9.71,0.0,9.933,0.09,10.155,0.18,10.822,0.18,11.045,0.149,11.268,0.055,11.49,0.0,11.88,0.0],"turn":[0.0,0.0,9.71,0.0,9.933,0.045,10.155,0.09,10.822,0.09,11.045,0.074,11.268,0.028,11.49,0.0,11.88,0.0],"transfer":[0.0,0.0,9.71,0.0,9.933,0.004,10.155,0.027,10.377,0.046,10.6,0.047,10.822,0.047,11.045,0.045,11.268,0.019,11.49,0.0,11.88,0.0],"grip":[0.0,0.0,9.34,0.0,9.71,0.18,9.933,0.181,10.155,0.519,10.377,0.923,10.6,0.94,11.045,0.94,11.268,0.77,11.49,0.18,11.88,0.0]}},{"prop":"gun","lin":0,"ch":{"x":[0.0,2.12,8.63,2.12,9.17,1.44,12.2,1.44,12.85,2.12],"z":[0.0,-1.71,12.85,-1.71],"yaw":[0.0,-1.571,12.85,-1.571],"walk":[0.0,0.0,8.63,-0.0,9.17,-0.68,12.2,-0.68,12.85,0.0],"crouch":[0.0,0.0,9.54,0.0,9.824,0.038,10.108,0.237,10.391,0.408,10.675,0.42,10.959,0.42,11.243,0.398,11.526,0.167,11.81,0.0,12.2,0.0],"lean":[0.0,0.0,9.17,0.0,9.54,0.028,9.824,0.084,10.108,0.379,10.391,0.633,10.675,0.65,10.959,0.65,11.243,0.618,11.526,0.275,11.81,0.028,12.2,0.0],"handY":[0.0,0.97,9.17,0.97,9.54,0.865,9.824,0.864,10.108,0.604,10.391,0.385,10.675,0.374,10.959,0.374,11.243,0.393,11.526,0.635,11.81,0.865,12.2,0.97],"reach":[0.0,0.29,9.17,0.29,9.54,0.12,9.824,0.12,10.108,0.312,10.391,0.553,10.675,0.564,10.959,0.564,11.243,0.561,11.526,0.404,11.81,0.12,12.2,0.29],"wave":[0.0,0.0,12.2,0.0],"hold":[0.0,1.0,12.2,1.0],"nod":[0.0,0.0,9.54,0.0,9.824,0.125,10.108,0.25,10.959,0.25,11.243,0.207,11.526,0.077,11.81,0.0,12.2,0.0],"turn":[0.0,0.0,9.54,0.0,9.824,0.11,10.108,0.22,10.959,0.22,11.243,0.182,11.526,0.067,11.81,0.0,12.2,0.0],"transfer":[0.0,0.0,9.54,0.0,9.824,0.005,10.108,0.034,10.391,0.058,10.675,0.06,10.959,0.06,11.243,0.057,11.526,0.024,11.81,0.0,12.2,0.0],"grip":[0.0,0.0,9.17,0.0,9.54,0.18,9.824,0.181,10.108,0.524,10.391,0.933,10.675,0.95,11.243,0.95,11.526,0.778,11.81,0.18,12.2,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-2.12,8.93,-2.12,9.47,-1.44,11.85,-1.44,12.5,-2.12],"z":[0.0,2.3,12.5,2.3],"yaw":[0.0,1.571,12.5,1.571],"walk":[0.0,0.0,8.93,-0.0,9.47,-0.68,11.85,-0.68,12.5,0.0],"crouch":[0.0,0.0,9.84,0.0,10.043,0.003,10.245,0.02,10.448,0.034,10.65,0.035,10.852,0.035,11.055,0.033,11.257,0.014,11.46,0.0,11.85,0.0],"lean":[0.0,0.0,9.47,0.0,9.84,0.028,10.043,0.035,10.245,0.074,10.448,0.108,10.65,0.11,10.852,0.11,11.055,0.106,11.257,0.061,11.46,0.028,11.85,0.0],"handY":[0.0,0.85,9.47,0.85,9.84,0.865,10.043,0.866,10.245,1.126,10.448,1.437,10.65,1.45,11.055,1.45,11.257,1.32,11.46,0.865,11.85,0.85],"reach":[0.0,0.03,9.47,0.03,9.84,0.12,10.043,0.12,10.245,0.316,10.448,0.55,10.65,0.56,11.055,0.56,11.257,0.462,11.46,0.12,11.85,0.03],"wave":[0.0,0.0,11.85,0.0],"hold":[0.0,0.0],"nod":[0.0,-0.0,9.84,-0.0,10.043,-0.03,10.245,-0.06,10.852,-0.06,11.055,-0.05,11.257,-0.018,11.46,-0.0,11.85,-0.0],"turn":[0.0,-0.0,9.84,-0.0,10.043,-0.155,10.245,-0.31,10.852,-0.31,11.055,-0.256,11.257,-0.095,11.46,-0.0,11.85,-0.0],"transfer":[0.0,-0.0,9.84,-0.0,10.043,-0.006,10.245,-0.036,10.448,-0.061,10.65,-0.063,10.852,-0.063,11.055,-0.06,11.257,-0.025,11.46,-0.0,11.85,-0.0],"grip":[0.0,0.0,9.47,0.0,9.84,0.18,10.043,0.18,10.245,0.341,10.448,0.532,10.65,0.54,11.055,0.54,11.257,0.46,11.46,0.18,11.85,0.0]}},{"prop":"tablet","lin":0,"ch":{"x":[0.0,2.12,8.72,2.12,9.26,1.44,11.9,1.44,12.55,2.12],"z":[0.0,0.12,12.55,0.12],"yaw":[0.0,-1.571,12.55,-1.571],"walk":[0.0,0.0,8.72,0.0,9.26,-0.68,11.9,-0.68,12.55,0.0],"crouch":[0.0,0.0,9.63,0.0,9.865,0.001,10.1,0.006,10.335,0.01,10.805,0.01,11.04,0.009,11.275,0.004,11.51,0.0,11.9,0.0],"lean":[0.0,0.06,9.26,0.06,9.63,0.028,9.865,0.034,10.1,0.063,10.335,0.088,10.57,0.09,10.805,0.09,11.04,0.087,11.275,0.053,11.51,0.028,11.9,0.06],"handY":[0.0,1.12,9.26,1.12,9.63,0.865,9.865,0.865,10.1,1.019,10.335,1.202,10.57,1.21,11.04,1.21,11.275,1.133,11.51,0.865,11.9,1.12],"reach":[0.0,0.32,9.26,0.32,9.63,0.12,9.865,0.12,10.1,0.245,10.335,0.394,10.57,0.4,11.04,0.4,11.275,0.338,11.51,0.12,11.9,0.32],"wave":[0.0,0.0,11.9,0.0],"hold":[0.0,1.0,11.9,1.0],"nod":[0.0,0.0,9.63,0.0,9.865,0.195,10.1,0.39,10.805,0.39,11.04,0.322,11.275,0.119,11.51,0.0,11.9,0.0],"turn":[0.0,0.0,9.63,0.0,9.865,0.045,10.1,0.09,10.805,0.09,11.04,0.074,11.275,0.028,11.51,0.0,11.9,0.0],"transfer":[0.0,0.0,9.63,0.0,9.865,0.003,10.1,0.017,10.335,0.029,10.57,0.03,10.805,0.03,11.04,0.028,11.275,0.012,11.51,0.0,11.9,0.0],"grip":[0.0,0.0,9.26,0.0,9.63,0.18,9.865,0.18,10.1,0.341,10.335,0.532,10.57,0.54,11.04,0.54,11.275,0.46,11.51,0.18,11.9,0.0]}}],"mix":false},"rainchange":{"dir":"in","extra":4.6,"len":13.3,"label":"WET TYRE SERVICE","actors":[{"prop":"gun","lin":0,"ch":{"x":[0.0,-2.12,8.54,-2.12,9.08,-1.44,11.97,-1.44,12.62,-2.12],"z":[0.0,1.7,12.62,1.7],"yaw":[0.0,1.571,12.62,1.571],"walk":[0.0,0.0,8.54,0.0,9.08,-0.68,11.97,-0.68,12.62,-0.0],"crouch":[0.0,0.0,9.45,0.0,9.716,0.018,9.983,0.113,10.249,0.194,10.515,0.2,10.781,0.2,11.048,0.19,11.314,0.079,11.58,0.0,11.97,0.0],"lean":[0.0,0.0,9.08,0.0,9.45,0.028,9.716,0.061,9.983,0.232,10.249,0.38,10.515,0.39,10.781,0.39,11.048,0.371,11.314,0.172,11.58,0.028,11.97,0.0],"handY":[0.0,0.97,9.08,0.97,9.45,0.865,9.716,0.865,9.983,0.796,10.249,0.642,10.515,0.71,10.781,0.785,11.048,0.71,11.314,0.745,11.58,0.865,11.97,0.97],"reach":[0.0,0.29,9.08,0.29,9.45,0.12,9.716,0.12,9.983,0.276,10.249,0.462,10.515,0.47,11.048,0.47,11.314,0.375,11.58,0.12,11.97,0.29],"wave":[0.0,0.0,11.97,0.0],"hold":[0.0,1.0,11.97,1.0],"nod":[0.0,0.0,9.45,0.0,9.716,0.095,9.983,0.19,10.781,0.19,11.048,0.157,11.314,0.058,11.58,0.0,11.97,0.0],"turn":[0.0,-0.0,9.45,-0.0,9.716,-0.035,9.983,-0.07,10.781,-0.07,11.048,-0.058,11.314,-0.021,11.58,-0.0,11.97,-0.0],"transfer":[0.0,-0.0,9.45,-0.0,9.716,-0.005,9.983,-0.034,10.249,-0.058,10.515,-0.06,10.781,-0.06,11.048,-0.057,11.314,-0.024,11.58,-0.0,11.97,-0.0],"grip":[0.0,0.0,9.08,0.0,9.45,0.18,9.716,0.181,9.983,0.533,10.249,0.952,10.515,0.97,11.048,0.97,11.314,0.794,11.58,0.18,11.97,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,2.12,8.8,2.12,9.34,1.44,11.88,1.44,12.53,2.12],"z":[0.0,1.7,12.53,1.7],"yaw":[0.0,-1.571,12.53,-1.571],"walk":[0.0,0.0,8.8,0.0,9.34,-0.68,11.88,-0.68,12.53,0.0],"crouch":[0.0,0.0,9.933,0.0,10.155,0.02,10.377,0.144,10.6,0.272,10.822,0.299,11.045,0.299,11.268,0.169,11.49,0.0,11.88,0.0],"lean":[0.0,0.0,9.34,0.0,9.71,0.028,9.933,0.028,10.155,0.06,10.377,0.255,10.6,0.458,10.822,0.5,11.045,0.5,11.268,0.295,11.49,0.028,11.88,0.0],"handY":[0.0,0.85,9.34,0.85,9.71,0.865,9.933,0.865,10.155,0.816,10.377,0.703,10.6,0.534,10.822,0.51,11.045,0.51,11.268,0.649,11.49,0.865,11.88,0.85],"reach":[0.0,0.03,9.34,0.03,9.71,0.12,9.933,0.12,10.155,0.292,10.377,0.511,10.6,0.604,10.822,0.61,11.045,0.61,11.268,0.481,11.49,0.12,11.88,0.03],"wave":[0.0,0.0,11.88,0.0],"hold":[0.0,0.0],"nod":[0.0,0.0,9.71,0.0,9.933,0.065,10.155,0.13,10.822,0.13,11.045,0.108,11.268,0.04,11.49,0.0,11.88,0.0],"turn":[0.0,0.0,9.71,0.0,9.933,0.04,10.155,0.08,10.822,0.08,11.045,0.066,11.268,0.024,11.49,0.0,11.88,0.0],"transfer":[0.0,0.0,9.933,0.0,10.155,0.003,10.377,0.024,10.6,0.046,10.822,0.05,11.045,0.05,11.268,0.028,11.49,0.0,11.88,0.0],"grip":[0.0,0.0,9.34,0.0,9.71,0.18,9.933,0.181,10.155,0.51,10.377,0.903,10.6,0.92,11.045,0.92,11.268,0.755,11.49,0.18,11.88,0.0]}},{"prop":"gun","lin":0,"ch":{"x":[0.0,2.12,8.63,2.12,9.17,1.44,12.2,1.44,12.85,2.12],"z":[0.0,-1.7,12.85,-1.7],"yaw":[0.0,-1.571,12.85,-1.571],"walk":[0.0,0.0,8.63,-0.0,9.17,-0.68,12.2,-0.68,12.85,0.0],"crouch":[0.0,0.0,9.54,0.0,9.824,0.012,10.108,0.077,10.391,0.133,10.675,0.137,10.959,0.137,11.243,0.13,11.526,0.054,11.81,0.0,12.2,0.0],"lean":[0.0,0.0,9.17,0.0,9.54,0.028,9.824,0.052,10.108,0.176,10.391,0.283,10.675,0.29,10.959,0.29,11.243,0.276,11.526,0.132,11.81,0.028,12.2,0.0],"handY":[0.0,0.97,9.17,0.97,9.54,0.865,9.824,0.865,10.108,0.858,10.391,0.85,11.243,0.85,11.526,0.853,11.81,0.865,12.2,0.97],"reach":[0.0,0.29,9.17,0.29,9.54,0.12,9.824,0.12,10.108,0.33,10.391,0.579,10.675,0.59,11.243,0.59,11.526,0.485,11.81,0.12,12.2,0.29],"wave":[0.0,0.0,12.2,0.0],"hold":[0.0,1.0,12.2,1.0],"nod":[0.0,0.0,9.54,0.0,9.824,0.055,10.108,0.11,10.959,0.11,11.243,0.091,11.526,0.034,11.81,0.0,12.2,0.0],"turn":[0.0,0.0,9.54,0.0,9.824,0.04,10.108,0.08,10.959,0.08,11.243,0.066,11.526,0.024,11.81,0.0,12.2,0.0],"transfer":[0.0,0.0,9.54,0.0,9.824,0.005,10.108,0.03,10.391,0.052,10.675,0.054,10.959,0.054,11.243,0.051,11.526,0.021,11.81,0.0,12.2,0.0],"grip":[0.0,0.0,9.17,0.0,9.54,0.18,9.824,0.181,10.108,0.528,10.391,0.942,10.675,0.96,11.243,0.96,11.526,0.786,11.81,0.18,12.2,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-2.12,8.93,-2.12,9.47,-1.44,11.85,-1.44,12.5,-2.12],"z":[0.0,-1.7,12.5,-1.7],"yaw":[0.0,1.571,12.5,1.571],"walk":[0.0,0.0,8.93,-0.0,9.47,-0.68,11.85,-0.68,12.5,0.0],"crouch":[0.0,0.0,9.84,0.0,10.043,0.017,10.245,0.106,10.448,0.183,10.65,0.188,10.852,0.188,11.055,0.178,11.257,0.075,11.46,0.0,11.85,0.0],"lean":[0.0,0.0,9.47,0.0,9.84,0.028,10.043,0.052,10.245,0.176,10.448,0.283,10.65,0.29,10.852,0.29,11.055,0.276,11.257,0.132,11.46,0.028,11.85,0.0],"handY":[0.0,0.85,9.47,0.85,9.84,0.865,10.043,0.865,10.245,0.823,10.448,0.772,10.65,0.77,11.055,0.77,11.257,0.81,11.46,0.865,11.85,0.85],"reach":[0.0,0.03,9.47,0.03,9.84,0.12,10.043,0.12,10.245,0.321,10.448,0.56,10.65,0.57,11.055,0.57,11.257,0.457,11.46,0.12,11.85,0.03],"wave":[0.0,0.0,11.85,0.0],"hold":[0.0,0.0],"nod":[0.0,0.0,9.84,0.0,10.043,0.035,10.245,0.07,10.852,0.07,11.055,0.058,11.257,0.021,11.46,0.0,11.85,0.0],"turn":[0.0,-0.0,9.84,-0.0,10.043,-0.13,10.245,-0.26,10.852,-0.26,11.055,-0.215,11.257,-0.08,11.46,-0.0,11.85,-0.0],"transfer":[0.0,-0.0,9.84,-0.0,10.043,-0.006,10.245,-0.035,10.448,-0.06,10.65,-0.062,10.852,-0.062,11.055,-0.059,11.257,-0.025,11.46,-0.0,11.85,-0.0],"grip":[0.0,0.0,9.47,0.0,9.84,0.18,10.043,0.18,10.245,0.327,10.448,0.503,10.65,0.51,11.055,0.51,11.257,0.436,11.46,0.18,11.85,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,2.12,8.72,2.12,9.26,1.44,11.9,1.44,12.55,2.12],"z":[0.0,0.18,12.55,0.18],"yaw":[0.0,-1.571,12.55,-1.571],"walk":[0.0,0.0,8.72,0.0,9.26,-0.68,11.9,-0.68,12.55,0.0],"crouch":[0.0,0.0,9.63,0.0,9.865,0.005,10.1,0.034,10.335,0.058,10.57,0.06,10.805,0.06,11.04,0.057,11.275,0.024,11.51,0.0,11.9,0.0],"lean":[0.0,0.0,9.26,0.0,9.63,0.028,9.865,0.036,10.1,0.08,10.335,0.117,10.57,0.12,10.805,0.12,11.04,0.115,11.275,0.065,11.51,0.028,11.9,0.0],"handY":[0.0,0.85,9.26,0.85,9.63,0.865,9.865,0.865,10.1,1.032,10.335,1.232,10.57,1.24,11.04,1.24,11.275,1.156,11.51,0.865,11.9,0.85],"reach":[0.0,0.03,9.26,0.03,9.63,0.12,9.865,0.12,10.1,0.308,10.335,0.531,10.57,0.54,11.04,0.54,11.275,0.446,11.51,0.12,11.9,0.03],"wave":[0.0,0.0,11.9,0.0],"hold":[0.0,0.0],"nod":[0.0,-0.0,9.63,-0.0,9.865,-0.025,10.1,-0.05,10.805,-0.05,11.04,-0.041,11.275,-0.015,11.51,-0.0,11.9,-0.0],"turn":[0.0,0.0,9.63,0.0,9.865,0.195,10.1,0.39,10.805,0.39,11.04,0.322,11.275,0.119,11.51,0.0,11.9,0.0],"transfer":[0.0,0.0,9.63,0.0,9.865,0.005,10.1,0.029,10.335,0.05,10.57,0.051,10.805,0.051,11.04,0.048,11.275,0.02,11.51,0.0,11.9,0.0],"grip":[0.0,0.0,9.26,0.0,9.63,0.18,9.865,0.18,10.1,0.153,10.335,0.121,10.57,0.12,11.04,0.12,11.275,0.133,11.51,0.18,11.9,0.0]}}],"mix":false},"pushback":{"dir":"in","extra":4.6,"len":13.3,"label":"PUSH BACK","actors":[{"prop":"none","lin":0,"ch":{"x":[0.0,2.12,6.85,2.12,7.55,1.44,11.97,1.44,12.62,2.12],"z":[0.0,-1.05,7.96,-1.05,7.97,-1.075,8.07,-1.325,8.18,-1.53,8.29,-1.656,8.4,-1.7,12.62,-1.7],"yaw":[0.0,-1.571,12.62,-1.571],"walk":[0.0,0.0,6.85,0.0,7.55,-0.68,11.97,-0.68,12.62,-0.0],"crouch":[0.0,0.0,7.55,0.0,7.96,0.36,8.62,0.36,9.45,0.0,9.716,0.013,9.983,0.082,10.249,0.141,10.515,0.145,10.781,0.145,11.048,0.137,11.314,0.058,11.58,0.0,11.97,0.0],"lean":[0.0,0.0,7.55,0.0,7.96,0.26,8.62,0.26,9.45,0.028,9.716,0.049,9.983,0.159,10.249,0.254,10.515,0.26,10.781,0.26,11.048,0.248,11.314,0.12,11.58,0.028,11.97,0.0],"handY":[0.0,0.85,7.55,0.85,7.96,0.5,8.62,0.5,9.45,0.865,9.716,0.865,9.983,0.943,10.249,1.036,10.515,1.04,11.048,1.04,11.314,1.001,11.58,0.865,11.97,0.85],"reach":[0.0,0.03,7.55,0.03,7.96,0.55,8.62,0.55,9.45,0.12,9.716,0.12,9.983,0.33,10.249,0.579,10.515,0.59,11.048,0.59,11.314,0.485,11.58,0.12,11.97,0.03],"wave":[0.0,0.0,11.97,0.0],"hold":[0.0,0.0],"nod":[0.0,-0.0,9.45,-0.0,9.716,-0.05,9.983,-0.1,10.781,-0.1,11.048,-0.083,11.314,-0.031,11.58,-0.0,11.97,-0.0],"turn":[0.0,0.0,9.45,0.0,9.716,0.09,9.983,0.18,10.781,0.18,11.048,0.149,11.314,0.055,11.58,0.0,11.97,0.0],"transfer":[0.0,-0.0,9.716,-0.0,9.983,-0.019,10.249,-0.0,10.515,0.033,10.781,0.0,11.048,-0.031,11.314,-0.0,11.97,-0.0],"grip":[0.0,0.0,8.62,0.0,9.45,0.18,9.716,0.18,9.983,0.283,10.249,0.405,10.515,0.41,11.048,0.41,11.314,0.359,11.58,0.18,11.97,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-2.12,6.85,-2.12,7.55,-1.44,11.88,-1.44,12.53,-2.12],"z":[0.0,-1.05,7.96,-1.05,7.97,-1.075,8.07,-1.325,8.18,-1.53,8.29,-1.656,8.4,-1.7,12.53,-1.7],"yaw":[0.0,1.571,12.53,1.571],"walk":[0.0,0.0,6.85,0.0,7.55,-0.68,11.88,-0.68,12.53,-0.0],"crouch":[0.0,0.0,7.55,0.0,7.96,0.36,8.62,0.36,9.71,0.0,9.933,0.016,10.155,0.102,10.377,0.175,10.6,0.18,10.822,0.18,11.045,0.171,11.268,0.072,11.49,0.0,11.88,0.0],"lean":[0.0,0.0,7.55,0.0,7.96,0.26,8.62,0.26,9.71,0.028,9.933,0.049,10.155,0.159,10.377,0.254,10.6,0.26,10.822,0.26,11.045,0.248,11.268,0.12,11.49,0.028,11.88,0.0],"handY":[0.0,0.85,7.55,0.85,7.96,0.5,8.62,0.5,9.71,0.865,9.933,0.865,10.155,0.894,10.377,0.929,10.6,0.93,11.045,0.93,11.268,0.915,11.49,0.865,11.88,0.85],"reach":[0.0,0.03,7.55,0.03,7.96,0.55,8.62,0.55,9.71,0.12,9.933,0.12,10.155,0.308,10.377,0.531,10.6,0.54,11.045,0.54,11.268,0.446,11.49,0.12,11.88,0.03],"wave":[0.0,0.0,11.88,0.0],"hold":[0.0,0.0],"nod":[0.0,-0.0,9.71,-0.0,9.933,-0.045,10.155,-0.09,10.822,-0.09,11.045,-0.074,11.268,-0.028,11.49,-0.0,11.88,-0.0],"turn":[0.0,-0.0,9.71,-0.0,9.933,-0.02,10.155,-0.04,10.822,-0.04,11.045,-0.033,11.268,-0.012,11.49,-0.0,11.88,-0.0],"transfer":[0.0,-0.0,9.71,-0.0,9.933,-0.004,10.155,-0.028,10.377,-0.048,10.6,-0.049,10.822,-0.049,11.045,-0.046,11.268,-0.019,11.49,-0.0,11.88,-0.0],"grip":[0.0,0.0,8.62,0.0,9.71,0.18,9.933,0.18,10.155,0.269,10.377,0.375,10.6,0.38,11.045,0.38,11.268,0.335,11.49,0.18,11.88,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,2.12,8.63,2.12,9.17,1.44,12.2,1.44,12.85,2.12],"z":[0.0,2.6,12.85,2.6],"yaw":[0.0,-1.571,12.85,-1.571],"walk":[0.0,0.0,8.63,-0.0,9.17,-0.68,12.2,-0.68,12.85,0.0],"crouch":[0.0,0.0,9.54,0.0,9.824,0.003,10.108,0.02,10.391,0.034,10.675,0.035,10.959,0.035,11.243,0.033,11.526,0.014,11.81,0.0,12.2,0.0],"lean":[0.0,0.0,9.17,0.0,9.54,0.028,9.824,0.028,10.108,0.029,10.391,0.03,11.243,0.03,11.526,0.029,11.81,0.028,12.2,0.0],"handY":[0.0,0.85,9.17,0.85,9.54,0.865,9.824,0.866,10.108,1.18,10.391,1.554,10.675,1.57,11.243,1.57,11.526,1.413,11.81,0.865,12.2,0.85],"reach":[0.0,0.03,9.17,0.03,9.54,0.12,9.824,0.12,10.108,0.285,10.391,0.482,10.675,0.49,11.243,0.49,11.526,0.407,11.81,0.12,12.2,0.03],"wave":[0.0,0.0,12.2,0.0],"hold":[0.0,0.0],"nod":[0.0,-0.0,9.54,-0.0,9.824,-0.025,10.108,-0.05,10.959,-0.05,11.243,-0.041,11.526,-0.015,11.81,-0.0,12.2,-0.0],"turn":[0.0,0.0,9.54,0.0,9.824,0.065,10.108,0.13,10.959,0.13,11.243,0.108,11.526,0.04,11.81,0.0,12.2,0.0],"transfer":[0.0,0.0,9.54,0.0,9.824,0.003,10.108,0.017,10.391,0.029,10.675,0.03,10.959,0.03,11.243,0.028,11.526,0.012,11.81,0.0,12.2,0.0],"grip":[0.0,0.0,9.17,0.0,9.54,0.18,9.824,0.18,10.108,0.135,10.391,0.082,10.675,0.08,11.243,0.08,11.526,0.102,11.81,0.18,12.2,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-2.12,8.93,-2.12,9.47,-1.44,11.85,-1.44,12.5,-2.12],"z":[0.0,2.6,12.5,2.6],"yaw":[0.0,1.571,12.5,1.571],"walk":[0.0,0.0,8.93,-0.0,9.47,-0.68,11.85,-0.68,12.5,0.0],"crouch":[0.0,0.0,9.84,0.0,10.043,0.007,10.245,0.041,10.448,0.07,10.65,0.072,10.852,0.072,11.055,0.068,11.257,0.029,11.46,0.0,11.85,0.0],"lean":[0.0,0.0,9.47,0.0,9.84,0.028,10.043,0.037,10.245,0.086,10.448,0.127,10.65,0.13,10.852,0.13,11.055,0.125,11.257,0.069,11.46,0.028,11.85,0.0],"handY":[0.0,0.85,9.47,0.85,9.84,0.865,10.043,0.865,10.245,1.006,10.448,1.039,10.65,1.18,10.852,1.32,11.055,1.18,11.257,1.025,11.46,0.865,11.85,0.85],"reach":[0.0,0.03,9.47,0.03,9.84,0.12,10.043,0.12,10.245,0.285,10.448,0.482,10.65,0.49,11.055,0.49,11.257,0.407,11.46,0.12,11.85,0.03],"wave":[0.0,0.0,11.85,0.0],"hold":[0.0,0.0],"nod":[0.0,0.0,9.84,0.0,10.043,0.05,10.245,0.1,10.852,0.1,11.055,0.083,11.257,0.031,11.46,0.0,11.85,0.0],"turn":[0.0,-0.0,9.84,-0.0,10.043,-0.035,10.245,-0.07,10.852,-0.07,11.055,-0.058,11.257,-0.021,11.46,-0.0,11.85,-0.0],"transfer":[0.0,-0.0,9.84,-0.0,10.043,-0.004,10.245,-0.023,10.448,-0.039,10.65,-0.04,10.852,-0.04,11.055,-0.038,11.257,-0.016,11.46,-0.0,11.85,-0.0],"grip":[0.0,0.0,9.47,0.0,9.84,0.18,10.043,0.18,10.245,0.171,10.448,0.16,11.055,0.16,11.257,0.164,11.46,0.18,11.85,0.0]}}],"mix":false},"scales":{"dir":"in","extra":4.6,"len":13.3,"label":"WEIGHBRIDGE CHECK","actors":[{"prop":"none","lin":0,"ch":{"x":[0.0,2.12,8.54,2.12,9.08,1.44,11.97,1.44,12.62,2.12],"z":[0.0,1.75,12.62,1.75],"yaw":[0.0,-1.571,12.62,-1.571],"walk":[0.0,0.0,8.54,0.0,9.08,-0.68,11.97,-0.68,12.62,-0.0],"crouch":[0.0,0.0,9.45,0.0,9.716,0.034,9.983,0.214,10.249,0.369,10.515,0.38,10.781,0.38,11.048,0.36,11.314,0.151,11.58,0.0,11.97,0.0],"lean":[0.0,0.0,9.08,0.0,9.45,0.028,9.716,0.074,9.983,0.311,10.249,0.516,10.515,0.53,10.781,0.53,11.048,0.504,11.314,0.227,11.58,0.028,11.97,0.0],"handY":[0.0,0.85,9.08,0.85,9.45,0.865,9.716,0.865,9.983,0.671,10.249,0.44,10.515,0.43,11.048,0.43,11.314,0.662,11.58,0.865,11.97,0.85],"reach":[0.0,0.03,9.08,0.03,9.45,0.12,9.716,0.12,9.983,0.303,10.249,0.521,10.515,0.53,11.048,0.53,11.314,0.398,11.58,0.12,11.97,0.03],"wave":[0.0,0.0,11.97,0.0],"hold":[0.0,0.0],"nod":[0.0,0.0,9.45,0.0,9.716,0.135,9.983,0.27,10.781,0.27,11.048,0.223,11.314,0.083,11.58,0.0,11.97,0.0],"turn":[0.0,0.0,9.45,0.0,9.716,0.145,9.983,0.29,10.781,0.29,11.048,0.24,11.314,0.089,11.58,0.0,11.97,0.0],"transfer":[0.0,0.0,9.45,0.0,9.716,0.005,9.983,0.032,10.249,0.055,10.515,0.057,10.781,0.057,11.048,0.054,11.314,0.023,11.58,0.0,11.97,0.0],"grip":[0.0,0.0,9.08,0.0,9.45,0.18,9.716,0.18,9.983,0.376,10.249,0.61,10.515,0.62,11.048,0.62,11.314,0.522,11.58,0.18,11.97,0.0]}},{"prop":"tablet","lin":0,"ch":{"x":[0.0,-2.12,8.8,-2.12,9.34,-1.44,11.88,-1.44,12.53,-2.12],"z":[0.0,0.23,12.53,0.23],"yaw":[0.0,1.571,12.53,1.571],"walk":[0.0,0.0,8.8,0.0,9.34,-0.68,11.88,-0.68,12.53,0.0],"crouch":[0.0,0.0,9.71,0.0,9.933,0.001,10.155,0.006,10.377,0.01,10.822,0.01,11.045,0.009,11.268,0.004,11.49,0.0,11.88,0.0],"lean":[0.0,0.06,9.34,0.06,9.71,0.028,9.933,0.034,10.155,0.063,10.377,0.088,10.6,0.09,10.822,0.09,11.045,0.087,11.268,0.053,11.49,0.028,11.88,0.06],"handY":[0.0,1.12,9.34,1.12,9.71,0.865,9.933,0.865,10.155,1.019,10.377,1.202,10.6,1.21,11.045,1.21,11.268,1.133,11.49,0.865,11.88,1.12],"reach":[0.0,0.32,9.34,0.32,9.71,0.12,9.933,0.12,10.155,0.245,10.377,0.394,10.6,0.4,11.045,0.4,11.268,0.338,11.49,0.12,11.88,0.32],"wave":[0.0,0.0,11.88,0.0],"hold":[0.0,1.0,11.88,1.0],"nod":[0.0,0.0,9.71,0.0,9.933,0.195,10.155,0.39,10.822,0.39,11.045,0.322,11.268,0.119,11.49,0.0,11.88,0.0],"turn":[0.0,-0.0,9.71,-0.0,9.933,-0.045,10.155,-0.09,10.822,-0.09,11.045,-0.074,11.268,-0.028,11.49,-0.0,11.88,-0.0],"transfer":[0.0,-0.0,9.71,-0.0,9.933,-0.003,10.155,-0.017,10.377,-0.029,10.6,-0.03,10.822,-0.03,11.045,-0.028,11.268,-0.012,11.49,-0.0,11.88,-0.0],"grip":[0.0,0.0,9.34,0.0,9.71,0.18,9.933,0.18,10.155,0.341,10.377,0.532,10.6,0.54,11.045,0.54,11.268,0.46,11.49,0.18,11.88,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-2.12,8.63,-2.12,9.17,-1.44,12.2,-1.44,12.85,-2.12],"z":[0.0,-1.75,12.85,-1.75],"yaw":[0.0,1.571,12.85,1.571],"walk":[0.0,0.0,8.63,-0.0,9.17,-0.68,12.2,-0.68,12.85,0.0],"crouch":[0.0,0.0,9.54,0.0,9.824,0.006,10.108,0.036,10.391,0.062,10.675,0.064,10.959,0.064,11.243,0.061,11.526,0.025,11.81,0.0,12.2,0.0],"lean":[0.0,0.0,9.17,0.0,9.54,0.028,9.824,0.046,10.108,0.142,10.391,0.224,10.675,0.23,10.959,0.23,11.243,0.22,11.526,0.108,11.81,0.028,12.2,0.0],"handY":[0.0,0.85,9.17,0.85,9.54,0.865,9.824,0.865,10.108,0.898,10.391,0.938,10.675,0.94,11.243,0.94,11.526,0.923,11.81,0.865,12.2,0.85],"reach":[0.0,0.03,9.17,0.03,9.54,0.12,9.824,0.12,10.108,0.254,10.391,0.413,10.675,0.42,11.243,0.42,11.526,0.353,11.81,0.12,12.2,0.03],"wave":[0.0,0.0,12.2,0.0],"hold":[0.0,0.0],"nod":[0.0,0.0,9.54,0.0,9.824,0.04,10.108,0.08,10.959,0.08,11.243,0.066,11.526,0.024,11.81,0.0,12.2,0.0],"turn":[0.0,-0.0,9.54,-0.0,9.824,-0.145,10.108,-0.29,10.959,-0.29,11.243,-0.24,11.526,-0.089,11.81,-0.0,12.2,-0.0],"transfer":[0.0,-0.0,9.54,-0.0,9.824,-0.004,10.108,-0.023,10.391,-0.039,10.675,-0.04,10.959,-0.04,11.243,-0.038,11.526,-0.016,11.81,-0.0,12.2,-0.0],"grip":[0.0,0.0,9.17,0.0,9.54,0.18,9.824,0.181,10.108,0.457,10.391,0.786,10.675,0.8,11.243,0.8,11.526,0.662,11.81,0.18,12.2,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,2.12,8.93,2.12,9.47,1.44,11.85,1.44,12.5,2.12],"z":[0.0,-0.32,12.5,-0.32],"yaw":[0.0,-1.571,12.5,-1.571],"walk":[0.0,0.0,8.93,-0.0,9.47,-0.68,11.85,-0.68,12.5,0.0],"crouch":[0.0,0.0,9.84,0.0,10.043,0.003,10.245,0.018,10.448,0.031,10.65,0.032,10.852,0.032,11.055,0.03,11.257,0.013,11.46,0.0,11.85,0.0],"lean":[0.0,0.0,9.47,0.0,9.84,0.028,10.043,0.027,10.245,0.023,10.448,0.02,11.055,0.02,11.257,0.025,11.46,0.028,11.85,0.0],"handY":[0.0,0.85,9.47,0.85,9.84,0.865,10.043,0.866,10.245,1.14,10.448,1.466,10.65,1.48,11.055,1.48,11.257,1.343,11.46,0.865,11.85,0.85],"reach":[0.0,0.03,9.47,0.03,9.84,0.12,10.043,0.12,10.245,0.254,10.448,0.413,10.65,0.42,11.055,0.42,11.257,0.353,11.46,0.12,11.85,0.03],"wave":[0.0,0.0,11.85,0.0],"hold":[0.0,0.0],"nod":[0.0,0.0,9.84,0.0,10.043,0.005,10.245,0.01,10.852,0.01,11.055,0.008,11.257,0.003,11.46,0.0,11.85,0.0],"turn":[0.0,0.0,9.84,0.0,10.043,0.035,10.245,0.07,10.852,0.07,11.055,0.058,11.257,0.021,11.46,0.0,11.85,0.0],"transfer":[0.0,0.0,9.84,0.0,10.043,0.002,10.245,0.011,10.448,0.019,10.65,0.02,10.852,0.02,11.055,0.019,11.257,0.008,11.46,0.0,11.85,0.0],"grip":[0.0,0.0,9.47,0.0,9.84,0.18,10.043,0.181,10.245,0.515,10.448,0.913,10.65,0.93,11.055,0.93,11.257,0.763,11.46,0.18,11.85,0.0]}}],"mix":false},"doublebay":{"dir":"out","extra":2.9,"len":13.459,"label":"DOUBLE STACK HOLD","actors":[{"prop":"none","lin":0,"ch":{"x":[0.0,-2.12,0.59,-2.12,1.13,-1.44,4.02,-1.44,4.67,-2.12],"z":[0.0,2.65,4.67,2.65],"yaw":[0.0,1.571,4.67,1.571],"walk":[0.0,0.0,0.59,0.0,1.13,-0.68,4.02,-0.68,4.67,-0.0],"crouch":[0.0,0.0,1.5,0.0,1.766,0.003,2.032,0.02,2.299,0.034,2.565,0.035,2.831,0.035,3.097,0.033,3.364,0.014,3.63,0.0,4.02,0.0],"lean":[0.0,0.0,1.13,0.0,1.5,0.028,1.766,0.028,2.032,0.029,2.299,0.03,3.097,0.03,3.364,0.029,3.63,0.028,4.02,0.0],"handY":[0.0,0.85,1.13,0.85,1.5,0.865,1.766,0.866,2.032,1.18,2.299,1.554,2.565,1.57,3.097,1.57,3.364,1.413,3.63,0.865,4.02,0.85],"reach":[0.0,0.03,1.13,0.03,1.5,0.12,1.766,0.12,2.032,0.285,2.299,0.482,2.565,0.49,3.097,0.49,3.364,0.407,3.63,0.12,4.02,0.03],"wave":[0.0,0.0,4.02,0.0],"hold":[0.0,0.0],"nod":[0.0,-0.0,1.5,-0.0,1.766,-0.025,2.032,-0.05,2.831,-0.05,3.097,-0.041,3.364,-0.015,3.63,-0.0,4.02,-0.0],"turn":[0.0,-0.0,1.5,-0.0,1.766,-0.065,2.032,-0.13,2.831,-0.13,3.097,-0.108,3.364,-0.04,3.63,-0.0,4.02,-0.0],"transfer":[0.0,-0.0,1.5,-0.0,1.766,-0.003,2.032,-0.017,2.299,-0.029,2.565,-0.03,2.831,-0.03,3.097,-0.028,3.364,-0.012,3.63,-0.0,4.02,-0.0],"grip":[0.0,0.0,1.13,0.0,1.5,0.18,1.766,0.18,2.032,0.135,2.299,0.082,2.565,0.08,3.097,0.08,3.364,0.102,3.63,0.18,4.02,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,2.12,0.85,2.12,1.39,1.44,3.93,1.44,4.58,2.12],"z":[0.0,-1.6,4.58,-1.6],"yaw":[0.0,-1.571,4.58,-1.571],"walk":[0.0,0.0,0.85,0.0,1.39,-0.68,3.93,-0.68,4.58,0.0],"crouch":[0.0,0.0,1.76,0.0,1.983,0.004,2.205,0.027,2.427,0.047,2.65,0.048,2.873,0.048,3.095,0.046,3.318,0.019,3.54,0.0,3.93,0.0],"lean":[0.0,0.0,1.39,0.0,1.76,0.028,1.983,0.035,2.205,0.074,2.427,0.108,2.65,0.11,2.873,0.11,3.095,0.106,3.318,0.061,3.54,0.028,3.93,0.0],"handY":[0.0,0.85,1.39,0.85,1.76,0.865,1.983,0.865,2.205,0.943,2.427,1.036,2.65,1.04,3.095,1.04,3.318,1.001,3.54,0.865,3.93,0.85],"reach":[0.0,0.03,1.39,0.03,1.76,0.12,1.983,0.12,2.205,0.196,2.427,0.286,2.65,0.29,3.095,0.29,3.318,0.252,3.54,0.12,3.93,0.03],"wave":[0.0,0.0,3.93,0.0],"hold":[0.0,0.0],"nod":[0.0,0.0,1.76,0.0,1.983,0.035,2.205,0.07,2.873,0.07,3.095,0.058,3.318,0.021,3.54,0.0,3.93,0.0],"turn":[0.0,0.0,1.76,0.0,1.983,0.11,2.205,0.22,2.873,0.22,3.095,0.182,3.318,0.067,3.54,0.0,3.93,0.0],"transfer":[0.0,0.0,1.76,0.0,1.983,0.002,2.205,0.014,2.427,0.023,2.65,0.024,2.873,0.024,3.095,0.023,3.318,0.01,3.54,0.0,3.93,0.0],"grip":[0.0,0.0,1.39,0.0,1.76,0.18,1.983,0.181,2.205,0.484,2.427,0.845,2.65,0.86,3.095,0.86,3.318,0.708,3.54,0.18,3.93,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-2.12,0.68,-2.12,1.22,-1.44,4.25,-1.44,4.9,-2.12],"z":[0.0,-0.4,4.9,-0.4],"yaw":[0.0,1.571,4.9,1.571],"walk":[0.0,0.0,0.68,-0.0,1.22,-0.68,4.25,-0.68,4.9,0.0],"crouch":[0.0,0.0,1.59,0.0,1.874,0.001,2.157,0.007,2.441,0.013,3.009,0.013,3.292,0.012,3.576,0.005,3.86,0.0,4.25,0.0],"lean":[0.0,0.0,1.22,0.0,1.59,0.028,1.874,0.033,2.157,0.057,2.441,0.079,2.725,0.08,3.009,0.08,3.292,0.077,3.576,0.049,3.86,0.028,4.25,0.0],"handY":[0.0,0.85,1.22,0.85,1.59,0.865,1.874,0.866,2.157,1.144,2.441,1.476,2.725,1.49,3.292,1.49,3.576,1.351,3.86,0.865,4.25,0.85],"reach":[0.0,0.03,1.22,0.03,1.59,0.12,1.874,0.12,2.157,0.174,2.441,0.237,2.725,0.24,3.292,0.24,3.576,0.213,3.86,0.12,4.25,0.03],"wave":[0.0,0.0,4.25,0.0],"hold":[0.0,0.0],"nod":[0.0,0.0,1.59,0.0,1.874,0.085,2.157,0.17,3.009,0.17,3.292,0.141,3.576,0.052,3.86,0.0,4.25,0.0],"turn":[0.0,-0.0,1.59,-0.0,1.874,-0.095,2.157,-0.19,3.009,-0.19,3.292,-0.157,3.576,-0.058,3.86,-0.0,4.25,-0.0],"transfer":[0.0,-0.0,1.59,-0.0,1.874,-0.002,2.157,-0.011,2.441,-0.019,2.725,-0.02,3.009,-0.02,3.292,-0.019,3.576,-0.008,3.86,-0.0,4.25,-0.0],"grip":[0.0,0.0,1.22,0.0,1.59,0.18,1.874,0.18,2.157,0.408,2.441,0.679,2.725,0.69,3.292,0.69,3.576,0.576,3.86,0.18,4.25,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,2.12,0.98,2.12,1.52,1.44,3.9,1.44,4.55,2.12],"z":[0.0,2.62,4.55,2.62],"yaw":[0.0,-1.571,4.55,-1.571],"walk":[0.0,0.0,0.98,-0.0,1.52,-0.68,3.9,-0.68,4.55,0.0],"crouch":[0.0,0.0,1.89,0.0,2.093,0.004,2.295,0.023,2.497,0.04,2.7,0.041,2.903,0.041,3.105,0.039,3.307,0.016,3.51,0.0,3.9,0.0],"lean":[0.0,0.0,1.52,0.0,1.89,0.028,2.093,0.036,2.295,0.08,2.497,0.117,2.7,0.12,2.903,0.12,3.105,0.115,3.307,0.065,3.51,0.028,3.9,0.0],"handY":[0.0,0.85,1.52,0.85,1.89,0.865,2.093,0.865,2.295,1.095,2.497,1.368,2.7,1.38,3.105,1.38,3.307,1.265,3.51,0.865,3.9,0.85],"reach":[0.0,0.03,1.52,0.03,1.89,0.12,2.093,0.12,2.295,0.285,2.497,0.367,2.7,0.49,2.903,0.61,3.105,0.49,3.307,0.335,3.51,0.12,3.9,0.03],"wave":[0.0,0.0,3.9,0.0],"hold":[0.0,0.0],"nod":[0.0,-0.0,1.89,-0.0,2.093,-0.015,2.295,-0.03,2.903,-0.03,3.105,-0.025,3.307,-0.009,3.51,-0.0,3.9,-0.0],"turn":[0.0,0.0,1.89,0.0,2.093,0.085,2.295,0.17,2.903,0.17,3.105,0.141,3.307,0.052,3.51,0.0,3.9,0.0],"transfer":[0.0,0.0,1.89,0.0,2.093,0.005,2.295,0.032,2.497,0.054,2.7,0.056,2.903,0.056,3.105,0.053,3.307,0.022,3.51,0.0,3.9,0.0],"grip":[0.0,0.0,1.52,0.0,1.89,0.18,2.093,0.18,2.295,0.256,2.497,0.346,2.7,0.35,3.105,0.35,3.307,0.312,3.51,0.18,3.9,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,2.12,0.77,2.12,1.31,1.44,3.95,1.44,4.6,2.12],"z":[0.0,0.13,4.6,0.13],"yaw":[0.0,-1.571,4.6,-1.571],"walk":[0.0,0.0,0.77,0.0,1.31,-0.68,3.95,-0.68,4.6,0.0],"crouch":[0.0,0.0,1.68,0.0,1.915,0.001,2.15,0.008,2.385,0.014,2.855,0.014,3.09,0.013,3.325,0.006,3.56,0.0,3.95,0.0],"lean":[0.0,0.0,1.31,0.0,1.68,0.028,1.915,0.035,2.15,0.074,2.385,0.108,2.62,0.11,2.855,0.11,3.09,0.106,3.325,0.061,3.56,0.028,3.95,0.0],"handY":[0.0,0.85,1.31,0.85,1.68,0.865,1.915,0.865,2.15,1.015,2.385,1.192,2.62,1.2,3.09,1.2,3.325,1.125,3.56,0.865,3.95,0.85],"reach":[0.0,0.03,1.31,0.03,1.68,0.12,1.915,0.12,2.15,0.223,2.385,0.345,2.62,0.35,3.09,0.35,3.325,0.299,3.56,0.12,3.95,0.03],"wave":[0.0,0.0,3.95,0.0],"hold":[0.0,0.0],"nod":[0.0,0.0,1.68,0.0,1.915,0.205,2.15,0.41,2.855,0.41,3.09,0.339,3.325,0.125,3.56,0.0,3.95,0.0],"turn":[0.0,0.0,1.68,0.0,1.915,0.09,2.15,0.18,2.855,0.18,3.09,0.149,3.325,0.055,3.56,0.0,3.95,0.0],"transfer":[0.0,0.0,1.68,0.0,1.915,0.004,2.15,0.023,2.385,0.039,2.62,0.04,2.855,0.04,3.09,0.038,3.325,0.016,3.56,0.0,3.95,0.0],"grip":[0.0,0.0,1.31,0.0,1.68,0.18,1.915,0.18,2.15,0.256,2.385,0.346,2.62,0.35,3.09,0.35,3.325,0.312,3.56,0.18,3.95,0.0]}}],"mix":false},"victory":{"dir":"in","extra":4.6,"len":17.11,"label":"WINNING RETURN","actors":[{"prop":"none","lin":0,"ch":{"x":[0.0,2.12,10.85,2.12,11.39,1.44,14.28,1.44,14.93,2.12],"z":[0.0,1.64,14.93,1.64],"yaw":[0.0,-1.571,14.93,-1.571],"walk":[0.0,0.0,10.85,0.0,11.39,-0.68,14.28,-0.68,14.93,0.0],"crouch":[0.0,0.0,11.76,0.0,12.026,0.003,12.292,0.021,12.559,0.036,12.825,0.037,13.091,0.037,13.357,0.035,13.624,0.015,13.89,0.0,14.28,0.0],"lean":[0.0,0.0,11.39,0.0,11.76,0.028,12.026,0.021,12.292,-0.017,12.559,-0.049,12.825,-0.051,13.091,-0.051,13.357,-0.047,13.624,-0.003,13.89,0.028,14.28,0.0],"handY":[0.0,0.85,11.39,0.85,11.76,0.865,12.026,0.866,12.292,1.251,12.559,1.572,12.825,1.73,13.091,1.85,13.357,1.73,13.624,1.45,13.89,0.865,14.28,0.85],"reach":[0.0,0.03,11.39,0.03,11.76,0.12,12.026,0.12,12.292,0.187,12.559,0.267,12.825,0.27,13.091,0.255,13.357,0.27,13.624,0.237,13.89,0.12,14.28,0.03],"wave":[0.0,0.0,14.28,0.0],"hold":[0.0,0.0],"nod":[0.0,-0.0,11.76,-0.0,12.026,-0.045,12.292,-0.09,13.091,-0.09,13.357,-0.074,13.624,-0.028,13.89,-0.0,14.28,-0.0],"turn":[0.0,0.0,11.76,0.0,12.026,0.08,12.292,0.16,13.091,0.16,13.357,0.132,13.624,0.049,13.89,0.0,14.28,0.0],"transfer":[0.0,0.0,11.76,0.0,12.026,0.004,12.292,0.026,12.559,0.045,12.825,0.046,13.091,0.046,13.357,0.044,13.624,0.018,13.89,0.0,14.28,0.0],"grip":[0.0,0.0,11.39,0.0,11.76,0.18,12.026,0.181,12.292,0.546,12.559,0.982,12.825,1.0,13.357,1.0,13.624,0.817,13.89,0.18,14.28,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-2.12,11.11,-2.12,11.65,-1.44,14.19,-1.44,14.84,-2.12],"z":[0.0,0.08,14.84,0.08],"yaw":[0.0,1.571,14.84,1.571],"walk":[0.0,0.0,11.11,-0.0,11.65,-0.68,14.19,-0.68,14.84,-0.0],"crouch":[0.0,0.0,12.02,0.0,12.243,0.003,12.465,0.018,12.688,0.031,12.91,0.032,13.132,0.032,13.355,0.03,13.577,0.013,13.8,0.0,14.19,0.0],"lean":[0.0,0.0,11.65,0.0,12.02,0.028,12.243,0.018,12.465,-0.036,12.688,-0.082,12.91,-0.085,13.132,-0.085,13.355,-0.079,13.577,-0.017,13.8,0.028,14.19,0.0],"handY":[0.0,0.85,11.65,0.85,12.02,0.865,12.243,0.866,12.465,1.318,12.688,1.857,12.91,1.88,13.355,1.88,13.577,1.654,13.8,0.865,14.19,0.85],"reach":[0.0,0.03,11.65,0.03,12.02,0.12,12.243,0.12,12.465,0.129,12.688,0.14,13.355,0.14,13.577,0.136,13.8,0.12,14.19,0.03],"wave":[0.0,0.0,14.19,0.0],"hold":[0.0,0.0],"nod":[0.0,-0.0,12.02,-0.0,12.243,-0.105,12.465,-0.21,13.132,-0.21,13.355,-0.174,13.577,-0.064,13.8,-0.0,14.19,-0.0],"turn":[0.0,-0.0,12.02,-0.0,12.243,-0.06,12.465,-0.12,13.132,-0.12,13.355,-0.099,13.577,-0.037,13.8,-0.0,14.19,-0.0],"transfer":[0.0,-0.0,12.02,-0.0,12.243,-0.003,12.465,-0.017,12.688,-0.03,12.91,-0.031,13.132,-0.031,13.355,-0.029,13.577,-0.012,13.8,-0.0,14.19,-0.0],"grip":[0.0,0.0,11.65,0.0,12.02,0.18,12.243,0.181,12.465,0.51,12.688,0.903,12.91,0.92,13.355,0.92,13.577,0.755,13.8,0.18,14.19,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,2.12,10.94,2.12,11.48,1.44,14.51,1.44,15.16,2.12],"z":[0.0,-1.6,15.16,-1.6],"yaw":[0.0,-1.571,15.16,-1.571],"walk":[0.0,0.0,10.94,0.0,11.48,-0.68,14.51,-0.68,15.16,0.0],"crouch":[0.0,0.0,11.85,0.0,12.134,0.001,12.417,0.008,12.701,0.014,13.269,0.014,13.553,0.013,13.836,0.006,14.12,0.0,14.51,0.0],"lean":[0.0,0.0,11.48,0.0,11.85,0.028,12.134,0.03,12.417,0.04,12.701,0.049,12.985,0.05,13.269,0.05,13.553,0.049,13.836,0.037,14.12,0.028,14.51,0.0],"handY":[0.0,0.85,11.48,0.85,11.85,0.865,12.134,0.865,12.417,1.09,12.701,1.359,12.985,1.37,13.553,1.37,13.836,1.257,14.12,0.865,14.51,0.85],"reach":[0.0,0.03,11.48,0.03,11.85,0.12,12.134,0.12,12.417,0.232,12.701,0.364,12.985,0.37,13.553,0.37,13.836,0.314,14.12,0.12,14.51,0.03],"wave":[0.0,0.0,14.51,0.0],"hold":[0.0,0.0],"nod":[0.0,-0.0,11.85,-0.0,12.134,-0.03,12.417,-0.06,13.269,-0.06,13.553,-0.05,13.836,-0.018,14.12,-0.0,14.51,-0.0],"turn":[0.0,0.0,11.85,0.0,12.134,0.015,12.417,0.03,13.269,0.03,13.553,0.025,13.836,0.009,14.12,0.0,14.51,0.0],"transfer":[0.0,0.0,11.85,0.0,12.134,0.002,12.417,0.014,12.701,0.023,12.985,0.024,13.269,0.024,13.553,0.023,13.836,0.01,14.12,0.0,14.51,0.0],"grip":[0.0,0.0,11.48,0.0,11.85,0.18,12.134,0.18,12.417,0.122,12.701,0.053,12.985,0.05,13.553,0.05,13.836,0.079,14.12,0.18,14.51,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-2.12,11.24,-2.12,11.78,-1.44,14.16,-1.44,14.81,-2.12],"z":[0.0,1.78,14.81,1.78],"yaw":[0.0,1.571,14.81,1.571],"walk":[0.0,0.0,11.24,0.0,11.78,-0.68,14.16,-0.68,14.81,0.0],"crouch":[0.0,0.0,12.15,0.0,12.352,0.002,12.555,0.014,12.757,0.024,12.96,0.025,13.162,0.025,13.365,0.024,13.567,0.01,13.77,0.0,14.16,0.0],"lean":[0.0,0.0,11.78,0.0,12.15,0.028,12.352,0.029,12.555,0.035,12.757,0.04,13.162,0.04,13.365,0.039,13.567,0.033,13.77,0.028,14.16,0.0],"handY":[0.0,0.85,11.78,0.85,12.15,0.865,12.352,0.866,12.555,1.265,12.757,1.74,12.96,1.76,13.365,1.76,13.567,1.56,13.77,0.865,14.16,0.85],"reach":[0.0,0.03,11.78,0.03,12.15,0.12,12.352,0.12,12.555,0.187,12.757,0.267,12.96,0.27,13.365,0.27,13.567,0.237,13.77,0.12,14.16,0.03],"wave":[0.0,0.0,14.16,0.0],"hold":[0.0,0.0],"nod":[0.0,-0.0,12.15,-0.0,12.352,-0.025,12.555,-0.05,13.162,-0.05,13.365,-0.041,13.567,-0.015,13.77,-0.0,14.16,-0.0],"turn":[0.0,-0.0,12.15,-0.0,12.352,-0.12,12.555,-0.24,12.757,-0.186,12.96,-0.24,13.162,-0.295,13.365,-0.198,13.567,-0.06,13.77,-0.0,14.16,-0.0],"transfer":[0.0,-0.0,12.15,-0.0,12.352,-0.003,12.555,-0.017,12.757,-0.029,12.96,-0.03,13.162,-0.03,13.365,-0.028,13.567,-0.012,13.77,-0.0,14.16,-0.0],"grip":[0.0,0.0,11.78,0.0,12.15,0.18,12.352,0.18,12.555,0.153,12.757,0.121,12.96,0.12,13.365,0.12,13.567,0.133,13.77,0.18,14.16,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,2.12,11.03,2.12,11.57,1.44,14.21,1.44,14.86,2.12],"z":[0.0,0.15,14.86,0.15],"yaw":[0.0,-1.571,14.86,-1.571],"walk":[0.0,0.0,11.03,-0.0,11.57,-0.68,14.21,-0.68,14.86,0.0],"crouch":[0.0,0.0,11.94,0.0,12.175,0.003,12.41,0.018,12.645,0.031,12.88,0.032,13.115,0.032,13.35,0.03,13.585,0.013,13.82,0.0,14.21,0.0],"lean":[0.0,0.0,11.57,0.0,11.94,0.028,12.175,0.018,12.41,-0.036,12.645,-0.082,12.88,-0.085,13.115,-0.085,13.35,-0.079,13.585,-0.017,13.82,0.028,14.21,0.0],"handY":[0.0,0.85,11.57,0.85,11.94,0.865,12.175,0.866,12.41,1.318,12.645,1.857,12.88,1.88,13.35,1.88,13.585,1.654,13.82,0.865,14.21,0.85],"reach":[0.0,0.03,11.57,0.03,11.94,0.12,12.175,0.12,12.41,0.129,12.645,0.14,13.35,0.14,13.585,0.136,13.82,0.12,14.21,0.03],"wave":[0.0,0.0,14.21,0.0],"hold":[0.0,0.0],"nod":[0.0,-0.0,11.94,-0.0,12.175,-0.105,12.41,-0.21,13.115,-0.21,13.35,-0.174,13.585,-0.064,13.82,-0.0,14.21,-0.0],"turn":[0.0,0.0,11.94,0.0,12.175,0.06,12.41,0.12,13.115,0.12,13.35,0.099,13.585,0.037,13.82,0.0,14.21,0.0],"transfer":[0.0,0.0,11.94,0.0,12.175,0.003,12.41,0.017,12.645,0.03,12.88,0.031,13.115,0.031,13.35,0.029,13.585,0.012,13.82,0.0,14.21,0.0],"grip":[0.0,0.0,11.57,0.0,11.94,0.18,12.175,0.181,12.41,0.51,12.645,0.903,12.88,0.92,13.35,0.92,13.585,0.755,13.82,0.18,14.21,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-2.12,11.31,-2.12,11.85,-1.44,14.58,-1.44,15.23,-2.12],"z":[0.0,-1.72,15.23,-1.72],"yaw":[0.0,1.571,15.23,1.571],"walk":[0.0,0.0,11.31,-0.0,11.85,-0.68,14.58,-0.68,15.23,0.0],"crouch":[0.0,0.0,12.22,0.0,12.466,0.001,12.713,0.008,12.959,0.014,13.451,0.014,13.697,0.013,13.944,0.006,14.19,0.0,14.58,0.0],"lean":[0.0,0.0,11.85,0.0,12.22,0.028,12.466,0.03,12.713,0.04,12.959,0.049,13.205,0.05,13.451,0.05,13.697,0.049,13.944,0.037,14.19,0.028,14.58,0.0],"handY":[0.0,0.85,11.85,0.85,12.22,0.865,12.466,0.865,12.713,1.09,12.959,1.359,13.205,1.37,13.697,1.37,13.944,1.257,14.19,0.865,14.58,0.85],"reach":[0.0,0.03,11.85,0.03,12.22,0.12,12.466,0.12,12.713,0.232,12.959,0.364,13.205,0.37,13.697,0.37,13.944,0.314,14.19,0.12,14.58,0.03],"wave":[0.0,0.0,14.58,0.0],"hold":[0.0,0.0],"nod":[0.0,-0.0,12.22,-0.0,12.466,-0.03,12.713,-0.06,13.451,-0.06,13.697,-0.05,13.944,-0.018,14.19,-0.0,14.58,-0.0],"turn":[0.0,-0.0,12.22,-0.0,12.466,-0.015,12.713,-0.03,13.451,-0.03,13.697,-0.025,13.944,-0.009,14.19,-0.0,14.58,-0.0],"transfer":[0.0,-0.0,12.22,-0.0,12.466,-0.002,12.713,-0.014,12.959,-0.023,13.205,-0.024,13.451,-0.024,13.697,-0.023,13.944,-0.01,14.19,-0.0,14.58,-0.0],"grip":[0.0,0.0,11.85,0.0,12.22,0.18,12.466,0.18,12.713,0.122,12.959,0.053,13.205,0.05,13.697,0.05,13.944,0.079,14.19,0.18,14.58,0.0]}}],"result":"win","mix":false},"retirement":{"dir":"in","extra":4.6,"len":18.66,"label":"RETIREMENT DEBRIEF","actors":[{"prop":"none","lin":0,"ch":{"x":[0.0,2.12,13.4,2.12,13.94,1.44,16.83,1.44,17.48,2.12],"z":[0.0,0.23,17.48,0.23],"yaw":[0.0,-1.571,17.48,-1.571],"walk":[0.0,0.0,13.4,0.0,13.94,-0.68,16.83,-0.68,17.48,0.0],"crouch":[0.0,0.0,14.576,0.0,14.843,0.015,15.109,0.048,15.375,0.084,15.641,0.111,15.907,0.116,16.44,0.116,16.83,0.0],"lean":[0.0,0.0,13.94,0.0,14.31,0.028,14.576,0.028,14.843,0.059,15.109,0.127,15.375,0.204,15.641,0.259,15.907,0.27,16.44,0.27,16.83,0.0],"handY":[0.0,0.85,13.94,0.85,14.31,0.865,14.576,0.865,14.843,0.861,15.109,0.851,15.375,0.84,15.641,0.832,15.907,0.83,16.44,0.83,16.83,0.85],"reach":[0.0,0.03,13.94,0.03,14.31,0.12,14.576,0.12,14.843,0.139,15.109,0.181,15.375,0.229,15.641,0.263,15.907,0.27,16.44,0.27,16.83,0.03],"wave":[0.0,0.0,16.83,0.0],"hold":[0.0,0.0],"nod":[0.0,0.0,14.31,0.0,14.576,0.048,14.843,0.162,15.109,0.294,15.375,0.398,15.641,0.43,16.44,0.43,16.83,0.0],"turn":[0.0,0.0,14.31,0.0,14.576,0.011,14.843,0.038,15.109,0.068,15.375,0.093,15.641,0.1,16.44,0.1,16.83,0.0],"transfer":[0.0,0.0,14.576,0.0,14.843,0.006,15.109,0.019,15.375,0.033,15.641,0.044,15.907,0.046,16.44,0.046,16.83,0.0],"grip":[0.0,0.0,13.94,0.0,14.31,0.18,14.576,0.18,14.843,0.183,15.109,0.188,15.375,0.195,15.641,0.199,15.907,0.2,16.44,0.2,16.83,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-2.12,13.66,-2.12,14.2,-1.44,16.74,-1.44,17.39,-2.12],"z":[0.0,0.09,17.39,0.09],"yaw":[0.0,1.571,17.39,1.571],"walk":[0.0,0.0,13.66,-0.0,14.2,-0.68,16.74,-0.68,17.39,-0.0],"crouch":[0.0,0.0,14.57,0.0,14.792,0.003,15.015,0.017,15.238,0.029,15.46,0.03,15.683,0.03,15.905,0.028,16.127,0.012,16.35,0.0,16.74,0.0],"lean":[0.0,0.0,14.2,0.0,14.57,0.028,14.792,0.036,15.015,0.08,15.238,0.117,15.46,0.12,15.683,0.12,15.905,0.115,16.127,0.065,16.35,0.028,16.74,0.0],"handY":[0.0,0.85,14.2,0.85,14.57,0.865,14.792,0.865,15.015,1.095,15.238,1.368,15.46,1.38,15.905,1.38,16.127,1.265,16.35,0.865,16.74,0.85],"reach":[0.0,0.03,14.2,0.03,14.57,0.12,14.792,0.12,15.015,0.294,15.238,0.501,15.46,0.51,15.905,0.51,16.127,0.423,16.35,0.12,16.74,0.03],"wave":[0.0,0.0,16.74,0.0],"hold":[0.0,0.0],"nod":[0.0,0.0,14.57,0.0,14.792,0.03,15.015,0.06,15.683,0.06,15.905,0.05,16.127,0.018,16.35,0.0,16.74,0.0],"turn":[0.0,-0.0,14.57,-0.0,14.792,-0.19,15.015,-0.38,15.683,-0.38,15.905,-0.314,16.127,-0.116,16.35,-0.0,16.74,-0.0],"transfer":[0.0,-0.0,14.57,-0.0,14.792,-0.004,15.015,-0.027,15.238,-0.046,15.46,-0.047,15.683,-0.047,15.905,-0.045,16.127,-0.019,16.35,-0.0,16.74,-0.0],"grip":[0.0,0.0,14.2,0.0,14.57,0.18,14.792,0.18,15.015,0.216,15.238,0.258,15.46,0.26,15.905,0.26,16.127,0.242,16.35,0.18,16.74,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,2.12,13.49,2.12,14.03,1.44,17.06,1.44,17.71,2.12],"z":[0.0,-1.72,17.71,-1.72],"yaw":[0.0,-1.571,17.71,-1.571],"walk":[0.0,0.0,13.49,0.0,14.03,-0.68,17.06,-0.68,17.71,0.0],"crouch":[0.0,0.0,14.4,0.0,14.684,0.005,14.968,0.031,15.251,0.053,15.535,0.055,15.819,0.055,16.102,0.052,16.386,0.022,16.67,0.0,17.06,0.0],"lean":[0.0,0.0,14.03,0.0,14.4,0.028,14.684,0.034,14.968,0.063,15.251,0.088,15.535,0.09,15.819,0.09,16.102,0.087,16.386,0.053,16.67,0.028,17.06,0.0],"handY":[0.0,0.85,14.03,0.85,14.4,0.865,14.684,0.865,14.968,0.89,15.251,0.919,15.535,0.92,16.102,0.92,16.386,0.908,16.67,0.865,17.06,0.85],"reach":[0.0,0.03,14.03,0.03,14.4,0.12,14.684,0.12,14.968,0.151,15.251,0.188,15.535,0.19,16.102,0.19,16.386,0.174,16.67,0.12,17.06,0.03],"wave":[0.0,0.0,17.06,0.0],"hold":[0.0,0.0],"nod":[0.0,0.0,14.4,0.0,14.684,0.174,14.968,0.4,15.251,0.347,15.535,0.22,15.819,0.093,16.102,0.033,16.386,0.028,16.67,0.0,17.06,0.0],"turn":[0.0,0.0,14.4,0.0,14.684,0.01,14.968,0.02,15.819,0.02,16.102,0.017,16.386,0.006,16.67,0.0,17.06,0.0],"transfer":[0.0,0.0,14.4,0.0,14.684,0.002,14.968,0.012,15.251,0.02,15.535,0.021,15.819,0.021,16.102,0.02,16.386,0.008,16.67,0.0,17.06,0.0],"grip":[0.0,0.0,14.03,0.0,14.4,0.18,14.684,0.18,14.968,0.144,15.251,0.102,15.535,0.1,16.102,0.1,16.386,0.118,16.67,0.18,17.06,0.0]}},{"prop":"tablet","lin":0,"ch":{"x":[0.0,-2.12,13.79,-2.12,14.33,-1.44,16.71,-1.44,17.36,-2.12],"z":[0.0,-1.7,17.36,-1.7],"yaw":[0.0,1.571,17.36,1.571],"walk":[0.0,0.0,13.79,0.0,14.33,-0.68,16.71,-0.68,17.36,0.0],"crouch":[0.0,0.0,14.7,0.0,14.903,0.001,15.105,0.006,15.308,0.01,15.713,0.01,15.915,0.009,16.118,0.004,16.32,0.0,16.71,0.0],"lean":[0.0,0.06,14.33,0.06,14.7,0.028,14.903,0.034,15.105,0.063,15.308,0.088,15.51,0.09,15.713,0.09,15.915,0.087,16.118,0.053,16.32,0.028,16.71,0.06],"handY":[0.0,1.12,14.33,1.12,14.7,0.865,14.903,0.865,15.105,1.019,15.308,1.202,15.51,1.21,15.915,1.21,16.118,1.133,16.32,0.865,16.71,1.12],"reach":[0.0,0.32,14.33,0.32,14.7,0.12,14.903,0.12,15.105,0.245,15.308,0.394,15.51,0.4,15.915,0.4,16.118,0.338,16.32,0.12,16.71,0.32],"wave":[0.0,0.0,16.71,0.0],"hold":[0.0,1.0,16.71,1.0],"nod":[0.0,0.0,14.7,0.0,14.903,0.195,15.105,0.39,15.713,0.39,15.915,0.322,16.118,0.119,16.32,0.0,16.71,0.0],"turn":[0.0,-0.0,14.7,-0.0,14.903,-0.045,15.105,-0.09,15.713,-0.09,15.915,-0.074,16.118,-0.028,16.32,-0.0,16.71,-0.0],"transfer":[0.0,-0.0,14.7,-0.0,14.903,-0.003,15.105,-0.017,15.308,-0.029,15.51,-0.03,15.713,-0.03,15.915,-0.028,16.118,-0.012,16.32,-0.0,16.71,-0.0],"grip":[0.0,0.0,14.33,0.0,14.7,0.18,14.903,0.18,15.105,0.341,15.308,0.532,15.51,0.54,15.915,0.54,16.118,0.46,16.32,0.18,16.71,0.0]}}],"result":"dnf","mix":false},"cooling":{"dir":"in","extra":4.6,"len":13.3,"label":"BRAKE COOLING","actors":[{"prop":"none","lin":0,"ch":{"x":[0.0,2.12,8.51,2.12,9.05,1.44,12.45,1.44,13.1,2.12],"z":[0.0,1.7,13.1,1.7],"yaw":[0.0,-1.571,13.1,-1.571],"walk":[0.0,0.0,8.51,-0.0,9.05,-0.68,12.45,-0.68,13.1,0.0],"crouch":[0.0,0.0,9.42,0.0,9.75,0.013,10.08,0.078,10.41,0.135,10.74,0.139,11.07,0.139,11.4,0.132,11.73,0.055,12.06,0.0,12.45,0.0],"lean":[0.0,0.0,9.05,0.0,9.42,0.028,9.75,0.055,10.08,0.198,10.41,0.322,10.74,0.33,11.07,0.33,11.4,0.314,11.73,0.148,12.06,0.028,12.45,0.0],"handY":[0.0,0.85,9.05,0.85,9.42,0.865,9.75,0.865,10.08,0.818,10.41,0.762,10.74,0.76,11.4,0.76,11.73,0.783,12.06,0.865,12.45,0.85],"reach":[0.0,0.03,9.05,0.03,9.42,0.12,9.75,0.12,10.08,0.276,10.41,0.4,10.74,0.47,11.07,0.535,11.4,0.47,11.73,0.353,12.06,0.12,12.45,0.03],"wave":[0.0,0.0,12.45,0.0],"hold":[0.0,0.0],"nod":[0.0,0.0,9.42,0.0,9.75,0.055,10.08,0.11,11.07,0.11,11.4,0.091,11.73,0.034,12.06,0.0,12.45,0.0],"turn":[0.0,0.0,9.42,0.0,9.75,0.06,10.08,0.12,11.07,0.12,11.4,0.099,11.73,0.037,12.06,0.0,12.45,0.0],"transfer":[0.0,0.0,9.42,0.0,9.75,0.002,10.08,0.012,10.41,0.021,10.74,0.022,11.07,0.022,11.4,0.021,11.73,0.009,12.06,0.0,12.45,0.0],"grip":[0.0,0.0,9.05,0.0,9.42,0.18,9.75,0.181,10.08,0.528,10.41,0.942,10.74,0.96,11.4,0.96,11.73,0.786,12.06,0.18,12.45,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-2.12,8.86,-2.12,9.4,-1.44,12.35,-1.44,13.0,-2.12],"z":[0.0,-1.7,13.0,-1.7],"yaw":[0.0,1.571,13.0,1.571],"walk":[0.0,0.0,8.86,-0.0,9.4,-0.68,12.35,-0.68,13.0,0.0],"crouch":[0.0,0.0,9.77,0.0,10.044,0.013,10.317,0.078,10.591,0.135,10.865,0.139,11.139,0.139,11.412,0.132,11.686,0.055,11.96,0.0,12.35,0.0],"lean":[0.0,0.0,9.4,0.0,9.77,0.028,10.044,0.055,10.317,0.198,10.591,0.322,10.865,0.33,11.139,0.33,11.412,0.314,11.686,0.148,11.96,0.028,12.35,0.0],"handY":[0.0,0.85,9.4,0.85,9.77,0.865,10.044,0.865,10.317,0.818,10.591,0.762,10.865,0.76,11.412,0.76,11.686,0.783,11.96,0.865,12.35,0.85],"reach":[0.0,0.03,9.4,0.03,9.77,0.12,10.044,0.12,10.317,0.276,10.591,0.4,10.865,0.47,11.139,0.535,11.412,0.47,11.686,0.353,11.96,0.12,12.35,0.03],"wave":[0.0,0.0,12.35,0.0],"hold":[0.0,0.0],"nod":[0.0,0.0,9.77,0.0,10.044,0.055,10.317,0.11,11.139,0.11,11.412,0.091,11.686,0.034,11.96,0.0,12.35,0.0],"turn":[0.0,-0.0,9.77,-0.0,10.044,-0.06,10.317,-0.12,11.139,-0.12,11.412,-0.099,11.686,-0.037,11.96,-0.0,12.35,-0.0],"transfer":[0.0,-0.0,9.77,-0.0,10.044,-0.002,10.317,-0.012,10.591,-0.021,10.865,-0.022,11.139,-0.022,11.412,-0.021,11.686,-0.009,11.96,-0.0,12.35,-0.0],"grip":[0.0,0.0,9.4,0.0,9.77,0.18,10.044,0.181,10.317,0.528,10.591,0.942,10.865,0.96,11.412,0.96,11.686,0.786,11.96,0.18,12.35,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,2.12,8.44,2.12,8.98,1.44,11.11,1.44,11.76,2.12],"z":[0.0,-1.7,11.76,-1.7],"yaw":[0.0,-1.571,11.76,-1.571],"walk":[0.0,0.0,8.44,0.0,8.98,-0.68,11.11,-0.68,11.76,0.0],"crouch":[0.0,0.0,9.35,0.0,9.521,0.007,9.692,0.041,9.864,0.071,10.035,0.073,10.206,0.073,10.377,0.069,10.549,0.029,10.72,0.0,11.11,0.0],"lean":[0.0,0.0,8.98,0.0,9.35,0.028,9.521,0.041,9.692,0.108,9.864,0.166,10.035,0.17,10.206,0.17,10.377,0.163,10.549,0.084,10.72,0.028,11.11,0.0],"handY":[0.0,0.85,8.98,0.85,9.35,0.865,9.521,0.865,9.692,0.979,9.864,1.114,10.035,1.12,10.377,1.12,10.549,1.063,10.72,0.865,11.11,0.85],"reach":[0.0,0.03,8.98,0.03,9.35,0.12,9.521,0.12,9.692,0.232,9.864,0.364,10.035,0.37,10.377,0.37,10.549,0.314,10.72,0.12,11.11,0.03],"wave":[0.0,0.0,11.11,0.0],"hold":[0.0,0.0],"nod":[0.0,0.0,9.35,0.0,9.521,0.155,9.692,0.31,10.206,0.31,10.377,0.256,10.549,0.095,10.72,0.0,11.11,0.0],"turn":[0.0,0.0,9.35,0.0,9.521,0.12,9.692,0.24,10.206,0.24,10.377,0.198,10.549,0.073,10.72,0.0,11.11,0.0],"transfer":[0.0,0.0,9.35,0.0,9.521,0.003,9.692,0.017,9.864,0.029,10.035,0.03,10.206,0.03,10.377,0.028,10.549,0.012,10.72,0.0,11.11,0.0],"grip":[0.0,0.0,8.98,0.0,9.35,0.18,9.521,0.18,9.692,0.318,9.864,0.483,10.035,0.49,10.377,0.49,10.549,0.421,10.72,0.18,11.11,0.0]}},{"prop":"tablet","lin":0,"ch":{"x":[0.0,-2.12,9.82,-2.12,10.36,-1.44,12.44,-1.44,13.09,-2.12],"z":[0.0,0.2,13.09,0.2],"yaw":[0.0,1.571,13.09,1.571],"walk":[0.0,0.0,9.82,0.0,10.36,-0.68,12.44,-0.68,13.09,-0.0],"crouch":[0.0,0.0,10.73,0.0,10.895,0.001,11.06,0.006,11.225,0.01,11.555,0.01,11.72,0.009,11.885,0.004,12.05,0.0,12.44,0.0],"lean":[0.0,0.06,10.36,0.06,10.73,0.028,10.895,0.034,11.06,0.063,11.225,0.088,11.39,0.09,11.555,0.09,11.72,0.087,11.885,0.053,12.05,0.028,12.44,0.06],"handY":[0.0,1.12,10.36,1.12,10.73,0.865,10.895,0.865,11.06,1.019,11.225,1.202,11.39,1.21,11.72,1.21,11.885,1.133,12.05,0.865,12.44,1.12],"reach":[0.0,0.32,10.36,0.32,10.73,0.12,10.895,0.12,11.06,0.245,11.225,0.394,11.39,0.4,11.72,0.4,11.885,0.338,12.05,0.12,12.44,0.32],"wave":[0.0,0.0,12.44,0.0],"hold":[0.0,1.0,12.44,1.0],"nod":[0.0,0.0,10.73,0.0,10.895,0.195,11.06,0.39,11.555,0.39,11.72,0.322,11.885,0.119,12.05,0.0,12.44,0.0],"turn":[0.0,-0.0,10.73,-0.0,10.895,-0.045,11.06,-0.09,11.555,-0.09,11.72,-0.074,11.885,-0.028,12.05,-0.0,12.44,-0.0],"transfer":[0.0,-0.0,10.73,-0.0,10.895,-0.003,11.06,-0.017,11.225,-0.029,11.39,-0.03,11.555,-0.03,11.72,-0.028,11.885,-0.012,12.05,-0.0,12.44,-0.0],"grip":[0.0,0.0,10.36,0.0,10.73,0.18,10.895,0.18,11.06,0.341,11.225,0.532,11.39,0.54,11.72,0.54,11.885,0.46,12.05,0.18,12.44,0.0]}}],"mix":false},"jackin":{"dir":"in","extra":4.6,"len":13.3,"label":"REAR JACK","actors":[{"prop":"jack","lin":0,"ch":{"x":[0.0,0.0,12.58,0.0],"z":[0.0,-4.84,8.55,-4.84,9.33,-4.16,11.75,-4.16,12.58,-4.84],"yaw":[0.0,0.0,12.58,0.0],"walk":[0.0,0.0,8.55,0.0,9.33,-0.68,11.75,-0.68,12.58,0.0],"crouch":[0.0,0.12,9.33,0.12,9.61,0.24,9.99,0.12,10.26,0.24,10.71,0.12],"lean":[0.0,0.2,9.33,0.2,9.61,0.32,9.99,0.2,10.26,0.32,10.71,0.2],"handY":[0.0,0.92,9.33,0.92,9.61,0.64,9.99,0.92,10.26,0.64,10.71,0.92],"reach":[0.0,0.5,9.33,0.5,9.61,0.6,9.99,0.5,10.26,0.6,10.71,0.5],"wave":[0.0,0.0],"hold":[0.0,1.0,10.71,1.0],"nod":[0.0,0.0,9.33,0.0,9.61,0.2,9.99,0.09,10.26,0.17,10.71,0.07,11.24,0.07,11.75,0.0],"turn":[0.0,0.0,10.71,0.0,11.24,0.29,11.75,0.0],"transfer":[0.0,0.0],"grip":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-2.12,7.52,-2.12,8.06,-1.44,10.37,-1.44,11.02,-2.12],"z":[0.0,2.54,11.02,2.54],"yaw":[0.0,1.571,11.02,1.571],"walk":[0.0,0.0,7.52,0.0,8.06,-0.68,10.37,-0.68,11.02,-0.0],"crouch":[0.0,0.0,8.43,0.0,8.624,0.005,8.817,0.034,9.011,0.058,9.205,0.06,9.399,0.06,9.593,0.057,9.786,0.024,9.98,0.0,10.37,0.0],"lean":[0.0,0.0,8.06,0.0,8.43,0.028,8.624,0.036,8.817,0.08,9.011,0.117,9.205,0.12,9.399,0.12,9.593,0.115,9.786,0.065,9.98,0.028,10.37,0.0],"handY":[0.0,0.85,8.06,0.85,8.43,0.865,8.624,0.865,8.817,1.032,9.011,1.232,9.205,1.24,9.593,1.24,9.786,1.156,9.98,0.865,10.37,0.85],"reach":[0.0,0.03,8.06,0.03,8.43,0.12,8.624,0.12,8.817,0.308,9.011,0.531,9.205,0.54,9.593,0.54,9.786,0.446,9.98,0.12,10.37,0.03],"wave":[0.0,0.0,10.37,0.0],"hold":[0.0,0.0],"nod":[0.0,-0.0,8.43,-0.0,8.624,-0.025,8.817,-0.05,9.399,-0.05,9.593,-0.041,9.786,-0.015,9.98,-0.0,10.37,-0.0],"turn":[0.0,-0.0,8.43,-0.0,8.624,-0.195,8.817,-0.39,9.399,-0.39,9.593,-0.322,9.786,-0.119,9.98,-0.0,10.37,-0.0],"transfer":[0.0,-0.0,8.43,-0.0,8.624,-0.005,8.817,-0.029,9.011,-0.05,9.205,-0.051,9.399,-0.051,9.593,-0.048,9.786,-0.02,9.98,-0.0,10.37,-0.0],"grip":[0.0,0.0,8.06,0.0,8.43,0.18,8.624,0.18,8.817,0.153,9.011,0.121,9.205,0.12,9.593,0.12,9.786,0.133,9.98,0.18,10.37,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,2.12,8.77,2.12,9.31,1.44,12.19,1.44,12.84,2.12],"z":[0.0,-1.68,12.84,-1.68],"yaw":[0.0,-1.571,12.84,-1.571],"walk":[0.0,0.0,8.77,0.0,9.31,-0.68,12.19,-0.68,12.84,-0.0],"crouch":[0.0,0.0,9.68,0.0,9.945,0.036,10.21,0.225,10.475,0.387,10.74,0.398,11.005,0.398,11.27,0.377,11.535,0.158,11.8,0.0,12.19,0.0],"lean":[0.0,0.0,9.31,0.0,9.68,0.028,9.945,0.054,10.21,0.193,10.475,0.312,10.74,0.32,11.005,0.32,11.27,0.305,11.535,0.144,11.8,0.028,12.19,0.0],"handY":[0.0,0.85,9.31,0.85,9.68,0.865,9.945,0.865,10.21,0.711,10.475,0.528,10.74,0.52,11.27,0.52,11.535,0.697,11.8,0.865,12.19,0.85],"reach":[0.0,0.03,9.31,0.03,9.68,0.12,9.945,0.12,10.21,0.321,10.475,0.56,10.74,0.57,11.27,0.57,11.535,0.418,11.8,0.12,12.19,0.03],"wave":[0.0,0.0,12.19,0.0],"hold":[0.0,0.0],"nod":[0.0,0.0,9.68,0.0,9.945,0.115,10.21,0.23,11.005,0.23,11.27,0.19,11.535,0.07,11.8,0.0,12.19,0.0],"turn":[0.0,0.0,9.68,0.0,9.945,0.035,10.21,0.07,11.005,0.07,11.27,0.058,11.535,0.021,11.8,0.0,12.19,0.0],"transfer":[0.0,0.0,9.68,0.0,9.945,0.004,10.21,0.023,10.475,0.04,10.74,0.041,11.005,0.041,11.27,0.039,11.535,0.016,11.8,0.0,12.19,0.0],"grip":[0.0,0.0,9.31,0.0,9.68,0.18,9.945,0.181,10.21,0.537,10.475,0.962,10.74,0.98,11.27,0.98,11.535,0.802,11.8,0.18,12.19,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-2.12,9.24,-2.12,9.78,-1.44,12.32,-1.44,12.97,-2.12],"z":[0.0,-1.68,12.97,-1.68],"yaw":[0.0,1.571,12.97,1.571],"walk":[0.0,0.0,9.24,0.0,9.78,-0.68,12.32,-0.68,12.97,-0.0],"crouch":[0.0,0.0,10.15,0.0,10.373,0.037,10.595,0.23,10.817,0.396,11.04,0.407,11.262,0.407,11.485,0.386,11.708,0.162,11.93,0.0,12.32,0.0],"lean":[0.0,0.0,9.78,0.0,10.15,0.028,10.373,0.064,10.595,0.255,10.817,0.419,11.04,0.43,11.262,0.43,11.485,0.409,11.708,0.188,11.93,0.028,12.32,0.0],"handY":[0.0,0.85,9.78,0.85,10.15,0.865,10.373,0.865,10.595,0.653,10.817,0.401,11.04,0.39,11.262,0.39,11.485,0.414,11.708,0.659,11.93,0.865,12.32,0.85],"reach":[0.0,0.03,9.78,0.03,10.15,0.12,10.373,0.12,10.595,0.303,10.817,0.521,11.04,0.53,11.262,0.53,11.485,0.525,11.708,0.382,11.93,0.12,12.32,0.03],"wave":[0.0,0.0,12.32,0.0],"hold":[0.0,0.0],"nod":[0.0,0.0,10.15,0.0,10.373,0.125,10.595,0.25,11.262,0.25,11.485,0.207,11.708,0.077,11.93,0.0,12.32,0.0],"turn":[0.0,-0.0,10.15,-0.0,10.373,-0.075,10.595,-0.15,11.262,-0.15,11.485,-0.124,11.708,-0.046,11.93,-0.0,12.32,-0.0],"transfer":[0.0,-0.0,10.15,-0.0,10.373,-0.004,10.595,-0.027,10.817,-0.046,11.04,-0.047,11.262,-0.047,11.485,-0.045,11.708,-0.019,11.93,-0.0,12.32,-0.0],"grip":[0.0,0.0,9.78,0.0,10.15,0.18,10.373,0.18,10.595,0.359,10.817,0.571,11.04,0.58,11.485,0.58,11.708,0.491,11.93,0.18,12.32,0.0]}}],"mix":false},"releasepit":{"dir":"out","extra":2.9,"len":13.459,"label":"PIT RELEASE","actors":[{"prop":"none","lin":0,"ch":{"x":[0.0,-2.12,0.14,-2.12,0.68,-1.44,3.92,-1.44,4.57,-2.12],"z":[0.0,2.57,4.57,2.57],"yaw":[0.0,1.571,4.57,1.571],"walk":[0.0,0.0,0.14,0.0,0.68,-0.68,3.92,-0.68,4.57,-0.0],"crouch":[0.0,0.0,1.05,0.0,1.36,0.003,1.67,0.018,1.98,0.031,2.29,0.032,2.6,0.032,2.91,0.03,3.22,0.013,3.53,0.0,3.92,0.0],"lean":[0.0,0.0,0.68,0.0,1.05,0.028,1.36,0.027,1.67,0.023,1.98,0.02,2.91,0.02,3.22,0.025,3.53,0.028,3.92,0.0],"handY":[0.0,0.85,0.68,0.85,1.05,0.865,1.36,0.866,1.67,1.14,1.98,1.466,2.29,1.48,2.91,1.48,3.22,1.343,3.53,0.865,3.92,0.85],"reach":[0.0,0.03,0.68,0.03,1.05,0.12,1.36,0.12,1.67,0.254,1.98,0.413,2.29,0.42,2.91,0.42,3.22,0.353,3.53,0.12,3.92,0.03],"wave":[0.0,0.0,3.92,0.0],"hold":[0.0,0.0],"nod":[0.0,0.0,1.05,0.0,1.36,0.005,1.67,0.01,2.6,0.01,2.91,0.008,3.22,0.003,3.53,0.0,3.92,0.0],"turn":[0.0,-0.0,1.05,-0.0,1.36,-0.035,1.67,-0.07,2.6,-0.07,2.91,-0.058,3.22,-0.021,3.53,-0.0,3.92,-0.0],"transfer":[0.0,-0.0,1.05,-0.0,1.36,-0.002,1.67,-0.011,1.98,-0.019,2.29,-0.02,2.6,-0.02,2.91,-0.019,3.22,-0.008,3.53,-0.0,3.92,-0.0],"grip":[0.0,0.0,0.68,0.0,1.05,0.18,1.36,0.181,1.67,0.515,1.98,0.913,2.29,0.93,2.91,0.93,3.22,0.763,3.53,0.18,3.92,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,2.12,0.19,2.12,0.73,1.44,2.61,1.44,3.26,2.12],"z":[0.0,-1.89,3.26,-1.89],"yaw":[0.0,-1.571,3.26,-1.571],"walk":[0.0,0.0,0.19,0.0,0.73,-0.68,2.61,-0.68,3.26,0.0],"crouch":[0.0,0.0,1.1,0.0,1.24,0.006,1.38,0.036,1.52,0.062,1.66,0.064,1.8,0.064,1.94,0.061,2.08,0.025,2.22,0.0,2.61,0.0],"lean":[0.0,0.0,0.73,0.0,1.1,0.028,1.24,0.046,1.38,0.142,1.52,0.224,1.66,0.23,1.8,0.23,1.94,0.22,2.08,0.108,2.22,0.028,2.61,0.0],"handY":[0.0,0.85,0.73,0.85,1.1,0.865,1.24,0.865,1.38,0.898,1.52,0.938,1.66,0.94,1.94,0.94,2.08,0.923,2.22,0.865,2.61,0.85],"reach":[0.0,0.03,0.73,0.03,1.1,0.12,1.24,0.12,1.38,0.254,1.52,0.413,1.66,0.42,1.94,0.42,2.08,0.353,2.22,0.12,2.61,0.03],"wave":[0.0,0.0,2.61,0.0],"hold":[0.0,0.0],"nod":[0.0,0.0,1.1,0.0,1.24,0.04,1.38,0.08,1.8,0.08,1.94,0.066,2.08,0.024,2.22,0.0,2.61,0.0],"turn":[0.0,0.0,1.1,0.0,1.24,0.145,1.38,0.29,1.8,0.29,1.94,0.24,2.08,0.089,2.22,0.0,2.61,0.0],"transfer":[0.0,0.0,1.1,0.0,1.24,0.004,1.38,0.023,1.52,0.039,1.66,0.04,1.8,0.04,1.94,0.038,2.08,0.016,2.22,0.0,2.61,0.0],"grip":[0.0,0.0,0.73,0.0,1.1,0.18,1.24,0.181,1.38,0.457,1.52,0.786,1.66,0.8,1.94,0.8,2.08,0.662,2.22,0.18,2.61,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-2.12,0.77,-2.12,1.31,-1.44,3.61,-1.44,4.26,-2.12],"z":[0.0,0.1,4.26,0.1],"yaw":[0.0,1.571,4.26,1.571],"walk":[0.0,0.0,0.77,0.0,1.31,-0.68,3.61,-0.68,4.26,0.0],"crouch":[0.0,0.0,1.68,0.0,1.872,0.001,2.065,0.008,2.258,0.014,2.642,0.014,2.835,0.013,3.028,0.006,3.22,0.0,3.61,0.0],"lean":[0.0,0.0,1.31,0.0,1.68,0.028,1.872,0.035,2.065,0.074,2.258,0.108,2.45,0.11,2.642,0.11,2.835,0.106,3.028,0.061,3.22,0.028,3.61,0.0],"handY":[0.0,0.85,1.31,0.85,1.68,0.865,1.872,0.865,2.065,1.015,2.258,1.192,2.45,1.2,2.835,1.2,3.028,1.125,3.22,0.865,3.61,0.85],"reach":[0.0,0.03,1.31,0.03,1.68,0.12,1.872,0.12,2.065,0.223,2.258,0.345,2.45,0.35,2.835,0.35,3.028,0.299,3.22,0.12,3.61,0.03],"wave":[0.0,0.0,3.61,0.0],"hold":[0.0,0.0],"nod":[0.0,0.0,1.68,0.0,1.872,0.205,2.065,0.41,2.642,0.41,2.835,0.339,3.028,0.125,3.22,0.0,3.61,0.0],"turn":[0.0,-0.0,1.68,-0.0,1.872,-0.09,2.065,-0.18,2.642,-0.18,2.835,-0.149,3.028,-0.055,3.22,-0.0,3.61,-0.0],"transfer":[0.0,-0.0,1.68,-0.0,1.872,-0.004,2.065,-0.023,2.258,-0.039,2.45,-0.04,2.642,-0.04,2.835,-0.038,3.028,-0.016,3.22,-0.0,3.61,-0.0],"grip":[0.0,0.0,1.31,0.0,1.68,0.18,1.872,0.18,2.065,0.256,2.258,0.346,2.45,0.35,2.835,0.35,3.028,0.312,3.22,0.18,3.61,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,2.12,2.42,2.12,2.96,1.44,4.93,1.44,5.58,2.12],"z":[0.0,2.78,5.58,2.78],"yaw":[0.0,-1.571,5.58,-1.571],"walk":[0.0,0.0,2.42,0.0,2.96,-0.68,4.93,-0.68,5.58,0.0],"crouch":[0.0,0.0,3.33,0.0,3.481,0.003,3.633,0.017,3.784,0.03,3.935,0.031,4.086,0.031,4.237,0.029,4.389,0.012,4.54,0.0,4.93,0.0],"lean":[0.0,0.0,2.96,0.0,3.33,0.028,3.481,0.034,3.633,0.063,3.784,0.088,3.935,0.09,4.086,0.09,4.237,0.087,4.389,0.053,4.54,0.028,4.93,0.0],"handY":[0.0,0.85,2.96,0.85,3.33,0.865,3.481,0.866,3.633,1.117,3.784,1.417,3.935,1.43,4.237,1.43,4.389,1.304,4.54,0.865,4.93,0.85],"reach":[0.0,0.03,2.96,0.03,3.33,0.12,3.481,0.12,3.633,0.214,3.784,0.325,3.935,0.33,4.237,0.33,4.389,0.283,4.54,0.12,4.93,0.03],"wave":[0.0,0.0,4.93,0.0],"hold":[0.0,0.0],"nod":[0.0,-0.0,3.33,-0.0,3.481,-0.025,3.633,-0.05,4.086,-0.05,4.237,-0.041,4.389,-0.015,4.54,-0.0,4.93,-0.0],"turn":[0.0,0.0,3.33,0.0,3.481,0.26,3.633,0.52,3.784,0.383,3.935,0.52,4.086,0.66,4.237,0.43,4.389,0.126,4.54,0.0,4.93,0.0],"transfer":[0.0,0.0,3.33,0.0,3.481,0.006,3.633,0.037,3.784,0.063,3.935,0.065,4.086,0.065,4.237,0.062,4.389,0.026,4.54,0.0,4.93,0.0],"grip":[0.0,0.0,2.96,0.0,3.33,0.18,3.481,0.18,3.633,0.171,3.784,0.16,4.237,0.16,4.389,0.164,4.54,0.18,4.93,0.0]}}],"mix":false},"tyrepull":{"dir":"out","extra":2.9,"len":13.459,"label":"BLANKETS OFF","actors":[{"prop":"none","lin":0,"ch":{"x":[0.0,2.12,0.18,2.12,0.72,1.44,2.16,1.44,2.84,2.12,3.37,2.12],"z":[0.0,1.7,3.37,1.7],"yaw":[0.0,-1.571,3.37,-1.571],"walk":[0.0,0.0,0.18,-0.0,0.72,-0.68,2.16,-0.68,2.84,-0.0,3.37,0.0],"crouch":[0.0,0.0,0.72,0.0,1.09,0.36,1.46,0.28,1.88,0.15,2.16,0.04,2.84,0.0],"lean":[0.0,0.0,0.72,0.0,1.09,0.26,1.46,0.23,1.88,0.09,2.16,-0.04,2.84,0.02],"handY":[0.0,0.85,0.72,0.85,1.09,0.5,1.46,0.64,1.88,0.91,2.16,1.1,2.84,1.03,3.37,0.95],"reach":[0.0,0.03,0.72,0.03,1.09,0.55,1.46,0.53,1.88,0.39,2.16,0.29],"wave":[0.0,0.0,1.09,0.0],"hold":[0.0,0.0],"nod":[0.0,0.0,0.72,0.0,1.09,0.19,1.46,0.19,1.88,0.08,2.16,0.08,2.84,0.0],"turn":[0.0,0.0,1.88,0.0,2.16,0.21,2.84,0.21,3.37,0.0],"transfer":[0.0,0.0],"grip":[0.0,0.0,0.72,0.0,1.09,0.95,1.46,0.91]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-2.12,0.38,-2.12,0.92,-1.44,2.36,-1.44,3.04,-2.12,3.57,-2.12],"z":[0.0,-1.7,3.57,-1.7],"yaw":[0.0,1.571,3.57,1.571],"walk":[0.0,0.0,0.38,-0.0,0.92,-0.68,2.36,-0.68,3.04,-0.0,3.57,0.0],"crouch":[0.0,0.0,0.92,0.0,1.29,0.36,1.66,0.28,2.08,0.15,2.36,0.04,3.04,0.0],"lean":[0.0,0.0,0.92,0.0,1.29,0.26,1.66,0.23,2.08,0.09,2.36,-0.04,3.04,0.02],"handY":[0.0,0.85,0.92,0.85,1.29,0.5,1.66,0.64,2.08,0.91,2.36,1.1,3.04,1.03,3.57,0.95],"reach":[0.0,0.03,0.92,0.03,1.29,0.55,1.66,0.53,2.08,0.39,2.36,0.29],"wave":[0.0,0.0,1.29,0.0],"hold":[0.0,0.0],"nod":[0.0,0.0,0.92,0.0,1.29,0.19,1.66,0.19,2.08,0.08,2.36,0.08,3.04,0.0],"turn":[0.0,0.0,2.08,0.0,2.36,-0.21,3.04,-0.21,3.57,0.0],"transfer":[0.0,0.0],"grip":[0.0,0.0,0.92,0.0,1.29,0.95,1.66,0.91]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-2.12,0.83,-2.12,1.37,-1.44,2.81,-1.44,3.49,-2.12,4.02,-2.12],"z":[0.0,1.7,4.02,1.7],"yaw":[0.0,1.571,4.02,1.571],"walk":[0.0,0.0,0.83,-0.0,1.37,-0.68,2.81,-0.68,3.49,-0.0,4.02,0.0],"crouch":[0.0,0.0,1.37,0.0,1.74,0.36,2.11,0.28,2.53,0.15,2.81,0.04,3.49,0.0],"lean":[0.0,0.0,1.37,0.0,1.74,0.26,2.11,0.23,2.53,0.09,2.81,-0.04,3.49,0.02],"handY":[0.0,0.85,1.37,0.85,1.74,0.5,2.11,0.64,2.53,0.91,2.81,1.1,3.49,1.03,4.02,0.95],"reach":[0.0,0.03,1.37,0.03,1.74,0.55,2.11,0.53,2.53,0.39,2.81,0.29],"wave":[0.0,0.0,1.74,0.0],"hold":[0.0,0.0],"nod":[0.0,0.0,1.37,0.0,1.74,0.19,2.11,0.19,2.53,0.08,2.81,0.08,3.49,0.0],"turn":[0.0,0.0,2.53,0.0,2.81,-0.21,3.49,-0.21,4.02,0.0],"transfer":[0.0,0.0],"grip":[0.0,0.0,1.37,0.0,1.74,0.95,2.11,0.91]}},{"prop":"none","lin":0,"ch":{"x":[0.0,2.12,1.05,2.12,1.59,1.44,3.03,1.44,3.71,2.12,4.24,2.12],"z":[0.0,-1.7,4.24,-1.7],"yaw":[0.0,-1.571,4.24,-1.571],"walk":[0.0,0.0,1.05,0.0,1.59,-0.68,3.03,-0.68,3.71,0.0,4.24,0.0],"crouch":[0.0,0.0,1.59,0.0,1.96,0.36,2.33,0.28,2.75,0.15,3.03,0.04,3.71,0.0],"lean":[0.0,0.0,1.59,0.0,1.96,0.26,2.33,0.23,2.75,0.09,3.03,-0.04,3.71,0.02],"handY":[0.0,0.85,1.59,0.85,1.96,0.5,2.33,0.64,2.75,0.91,3.03,1.1,3.71,1.03,4.24,0.95],"reach":[0.0,0.03,1.59,0.03,1.96,0.55,2.33,0.53,2.75,0.39,3.03,0.29],"wave":[0.0,0.0,1.96,0.0],"hold":[0.0,0.0],"nod":[0.0,0.0,1.59,0.0,1.96,0.19,2.33,0.19,2.75,0.08,3.03,0.08,3.71,0.0],"turn":[0.0,0.0,2.75,0.0,3.03,0.21,3.71,0.21,4.24,0.0],"transfer":[0.0,0.0],"grip":[0.0,0.0,1.59,0.0,1.96,0.95,2.33,0.91]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-2.12,2.49,-2.12,3.03,-1.44,5.04,-1.44,5.69,-2.12],"z":[0.0,0.06,5.69,0.06],"yaw":[0.0,1.571,5.69,1.571],"walk":[0.0,0.0,2.49,0.0,3.03,-0.68,5.04,-0.68,5.69,-0.0],"crouch":[0.0,0.0,3.4,0.0,3.556,0.002,3.712,0.014,3.869,0.024,4.025,0.025,4.181,0.025,4.337,0.024,4.494,0.01,4.65,0.0,5.04,0.0],"lean":[0.0,0.0,3.03,0.0,3.4,0.028,3.556,0.03,3.712,0.04,3.869,0.049,4.025,0.05,4.181,0.05,4.337,0.049,4.494,0.037,4.65,0.028,5.04,0.0],"handY":[0.0,0.85,3.03,0.85,3.4,0.865,3.556,0.866,3.712,1.3,3.869,1.818,4.025,1.84,4.337,1.84,4.494,1.623,4.65,0.865,5.04,0.85],"reach":[0.0,0.03,3.03,0.03,3.4,0.12,3.556,0.12,3.712,0.16,3.869,0.208,4.025,0.21,4.337,0.21,4.494,0.19,4.65,0.12,5.04,0.03],"wave":[0.0,0.0,5.04,0.0],"hold":[0.0,0.0],"nod":[0.0,-0.0,3.4,-0.0,3.556,-0.02,3.712,-0.04,4.181,-0.04,4.337,-0.033,4.494,-0.012,4.65,-0.0,5.04,-0.0],"turn":[0.0,-0.0,3.4,-0.0,3.556,-0.175,3.712,-0.35,4.181,-0.35,4.337,-0.289,4.494,-0.107,4.65,-0.0,5.04,-0.0],"transfer":[0.0,-0.0,3.4,-0.0,3.556,-0.005,3.712,-0.033,3.869,-0.056,4.025,-0.058,4.181,-0.058,4.337,-0.055,4.494,-0.023,4.65,-0.0,5.04,-0.0],"grip":[0.0,0.0,3.03,0.0,3.4,0.18,3.556,0.18,3.712,0.341,3.869,0.532,4.025,0.54,4.337,0.54,4.494,0.46,4.65,0.18,5.04,0.0]}}],"mix":false}};
  // @blender-choreo:end
  // One channel at t: Blender's SINE ease-in-out between keys, or linear for a
  // member baked off the car (lin). Flat [t0, v0, t1, v1, …]; before the first
  // key and after the last the channel holds.
  function value(k, t, lin) {
    const n = k.length;
    if (!(t > k[0])) return k[1];
    if (t >= k[n - 2]) return k[n - 1];
    let i = 2;
    while (k[i] < t) i += 2;
    const f = (t - k[i - 2]) / (k[i] - k[i - 2]), e = lin ? f : (1 - Math.cos(Math.PI * f)) / 2;
    return k[i - 1] + (k[i + 1] - k[i - 1]) * e;
  }
  // Clip playback shares the lazy load with its keys. Bind the garage
  // dependencies on first use so the data can arrive before the renderer.
  function makeCrew({ block, tube, ex }, { acc, place, mul }, keys, actors, value) {
    // Distance-driven footfalls. Each stance is fixed in bay space between
    // swings. The two ends use explicit marks so pausing never freezes a stride.
    const ramp = x => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };
    function stride(o, travel, length, count, lead, start, end, width, goal) {
      const u = Math.min(count, Math.max(0, travel / length * count)), step = length / count;
      for (let i = 0; i < 2; i++) {
        const side = i ? -1 : 1, first = side === lead ? 0 : 1;
        const k = first + 2 * Math.max(0, Math.ceil((u - first - 1) / 2));
        const f = ramp(u - k), j = 3 * i;
        const from = k === first ? start * side : k >= count ? length + end * side : (k - .5) * step;
        const to = k >= count - 2 ? length + end * side : (k + 1.5) * step;
        o.steps[j] = side * (width + (goal - width) * (k === first ? f : 1));
        o.steps[j + 1] = .08 + .056 * 4 * f * (1 - f);
        o.steps[j + 2] = from + (to - from) * f - travel;
      }
      o.feet = o.steps;
    }
    // In-place turns use two short steps per quarter turn. Counter-rotate
    // each support foot into the current body frame to keep its bay mark.
    function pivot(o,t,start,end,from,to,mirror,width,stagger=0) {
      if (t<start-.14 || t>end) return;
      // Preview the coming heading before shifting onto the first foot.
      if (!o.calm) {
        const ahead=ramp((t-start+.14)/(end-start)), body=ramp((t-start)/(end-start));
        o.turn+=.65*Math.tanh(mirror*(to-from)*(ahead-body)/.65);
      }
      if (t<start) return;
      const u=(t-start)/(end-start), delta=mirror*(to-from);
      const pairs=Math.ceil(Math.abs(delta)/1.55), phase=u*2*pairs;
      o.yaw=mirror*from+delta*ramp(u);
      o.feet=o.steps; o.footYaw=o.pivot;
      for (let i=0;i<2;i++) {
        const side=i ? -1 : 1, first=side*delta>0 ? 0 : 1;
        const k=Math.min(pairs-1,Math.floor(phase/2));
        const f=ramp(phase-2*k-first);
        const angle=mirror*from+delta*(k+f)/pairs;
        const rel=angle-o.yaw;
        o.pivot[i]=angle;
        o.steps[3*i]=side*(width*Math.cos(rel)+stagger*Math.sin(rel));
        o.steps[3*i+1]=.08+.044*4*f*(1-f);
        o.steps[3*i+2]=side*(stagger*Math.cos(rel)-width*Math.sin(rel));
      }
      if (!o.calm) {
        o.transfer+=.027*Math.sign(delta)*Math.sin(phase*Math.PI);
      }
    }
    // Smooth the abrupt reach keys without moving the car, props or route.
    // Map the short channel interval [a,b] into a longer anticipation window.
    function reachClock(t, a, b, start, end) {
      if (t < start) return Math.min(t,a);
      if (t > end) return Math.max(b,t);
      return a + (b-a) * (t-start)/(end-start);
    }
    // Front and rear gunners acknowledge the release separately. The gun
    // stays in the lower hand while the hand toward the nose signals.
    const RELEASE = [0, .032, .048, .016];
    function pitSignal(o, t, delay) {
      const arm = Math.sign(o.x);
      const up = ramp((t-1.848-delay)/.25);
      const glance = ramp((t-1.79-delay)/.23);
      o.turn = o.calm ? 0 : arm*.48*glance;
      o.nod = o.calm ? 0 : -.19*glance;
      o.signalArm = arm;
      o.open = up;
      // The rig accepts a midpoint plus signed offsets. Peel the signalling
      // glove away from the shared grip in an arc as the operator rises.
      o.offset = arm*.38*up;
      o.swing = arm*(.046*up + .21*up*(1-up));
      o.handY -= .38*up;
      o.reach += .21*up*(1-up) - .046*up;
    }
    const REACT = [.04, .18, .10, .27, .06, .21];
    const SETTLE = [.47, .43, .68, .51];
    const WALK = {check: [-1.8,-1.8,-1.45,2.154], debrief: [4.261,2.246,2.417,0], marshal: [11.653,8.031,2.358]};
    function performancePose(o, id, i, t, mirror) {
      o.feet = o.footYaw = null;
      o.load = o.open = o.workSide = o.settle = 0;
      o.pusher = id === "pushout" && i < 2;
      o.perform = id !== "pit" && !o.calm;
      o.twist = 0;
      o.swing = o.offset = o.nod = o.turn = o.signalArm = o.relax = o.inspect = o.roll = o.transfer = 0;
      const beat = o.calm ? 0 : .68 * Math.sin((2.3 + .19*i)*t + 2.4*i) + .32 * Math.sin(4.1*t + i);
      const lead = (i % 2 ? -1 : 1) * mirror, d = -o.walkDistance;
      if (id === "inspect" && i < 4) {
        const at = t - .15*i, delay = REACT[i]*.45;
        const down = ramp((at - 9.7 - delay) / SETTLE[i]) * (1 - ramp((at - 10.61 - delay) / (.75 + .04*i)));
        const reach = ramp((at - 9.77 - delay) / (SETTLE[i]+.04)) * (1-ramp((at - 10.52 - delay)/.72));
        if (at <= 11.6) stride(o, d, 1.7, 6, -lead, 0, .145 * lead, .14, .187);
        else stride(o, d - 1.7, -1, 4, lead, .145 * lead, 0, .187, .14);
        o.inspect = lead;
        o.roll = down;
        // Unweight the back foot as it travels back onto its toe.
        o.steps[lead === 1 ? 4 : 1] += .14 * down * (1 - down);
        // Seat the knee before working. Let the hips rise before recovering the boot.
        const seat = ramp((at-9.69-delay)/SETTLE[i]) * (1-ramp((at-10.59-delay)/(.75+.04*i)));
        o.crouch = (.4195 + .002 * (i >> 1)) * down;
        o.settle = seat;
        o.workSide = lead;
        o.open = .62*ramp((at-9.42-delay)/.27)*(1-reach);
        o.lean = .294 * down;
        o.hipLean = -.026 * down;
        o.handY = .85 - (.405 + .018 * beat) * (.78*down + .22*reach);
        o.reach = .03 + (.49 + .016 * beat) * (.34*down + .66*reach);
        // Pick up the hub before the hands go down. Hold attention
        // through contact, then look up just before standing.
        const acquire=ramp((at-9.18-delay)/.38);
        const clear=ramp((at-10.43-delay)/.48);
        o.nod = .26*acquire - .155*down - .20*clear + .105*clear*down + .018*beat*(1-down);
        o.turn = lead * (.09 + .09 * beat);
        o.transfer = lead * (.036 + .006*beat) * down;
        if (!o.calm) {
          const pull = ramp((at-10.48-delay)/.23)*(1-ramp((at-10.72-delay)/.39));
          o.transfer += lead*.037*pull;
          o.nod -= .07*pull;
          o.handY += .035*pull;
        }
        if (!o.calm) {
          const prep=ramp((at-9.48-delay)/.2)*(1-ramp((at-9.7-delay)/.24));
          o.transfer+=lead*.014*prep;
          o.crouch+=.012*prep;
        }
        o.offset = lead * .052 * reach;
        o.swing = .095 * (o.steps[1]-o.steps[4]) / .056;
      } else if (id === "pushout" && i < 2) {
        if (t <= 2.917) stride(o, d, 1.25, 4, -lead, 0, lead * .125, .14, .226);
        else stride(o, d - 1.25, .961, 3, -lead, lead * .125, -lead * .104, .226, .163);
        const load = o.brace * lead, release = ramp((t - 3.7 - .09 * i) / (.39 + .105*i));
        // Palms stay on the authored marks through the drive.
        o.load = load;
        o.open = ramp((t-.34-.055*i)/.57)*(1-release);
        const drive = ramp((t-1.37-.045*i)/.42)*(1-release);
        o.hipLean = -.045 * load + .032 * drive;
        o.lean += .025*drive;
        const catchStep = ramp((t-3.7-.06*i)/.32)*(1-ramp((t-4.04-.06*i)/.38));
        o.transfer = lead * (.019 * load + (o.calm ? 0 : .023 * Math.sin(9*d) + .037*catchStep));
        o.turn = lead * (.065 + .12 * release) + .032 * beat;
        o.nod = -.22 * load + .022 * beat;
        if (t >= 3.7) {
          o.crouch = .10 * (1 - release) + .052 * catchStep;
          o.lean = .22 * (1 - release) + .025*drive + .054 * catchStep;
          o.reach = .03 + .47 * (1 - release) + Math.max(0,o.reach-.03)*ramp((t-4.2)/.22);
          o.handY = Math.max(o.handY, .85 + .07 * (1 - release));
          o.signalArm = lead;
          o.relax = release;
          o.offset = lead * .076 * catchStep;
          // The second mechanic acknowledges at chest height. Scale the
          // actual lift so a delayed salute cannot pull the glove below rest.
          if (i === 1) o.handY = .85 + (o.handY - .85) * (1 - .49/.77 * ramp((t-4.2)/.15));
        }
      } else if (id === "sendoff") {
        const side = Math.sign(o.x), at = t - REACT[i];
        const follow = ramp((at - 4.1 - .11*(i%3)) / 1.95);
        const cue = at - 2.24 - .11*(i%3) - .048*(i>2);
        const call = ramp(cue / (.73 + .045*(i%3)));
        const lower = ramp((at - 5.05 - .32*(i%3)) / (.64 + .05*i));
        const gesture = call * (1-lower);
        o.open = i===5 ? 0 : ramp((cue+.16)/.48)*(1-lower);
        // Front pair give clearance, middle pair acknowledge, rear pair track.
        const pulse = o.calm ? 0 : ramp((at-4.32-.08*i)/.3)*(1-ramp((at-4.7-.08*i)/.43));
        o.turn = side * (-.69 + 1.01*follow + .058*beat);
        o.nod = .17 - .12*follow + .05*beat + .09*pulse;
        o.transfer = side * (.066*(follow-.5) + .017*beat);
        o.lean = .042*gesture + .028*pulse;
        // Keep the lane observer quiet. Let the other arms settle separately
        // after the common release, with the wrist trailing the elbow.
        const finish = at - 5.05 - .32*(i%3) - .09*(i%2);
        o.signalArm = lead;
        o.relax = i===5 ? 0 : call*(1-ramp((finish-.07)/(.68+.05*i)));
        if (!o.calm && i!==5) {
          const settle = ramp((finish-.24)/.33)*(1-ramp((finish-.6)/(.4+.04*i)));
          o.transfer -= side*(.019+.006*(i%3))*settle;
          o.open = ramp((cue+.16)/.48)*(1-ramp((finish-.12)/(.75+.05*i)));
        }
        o.handY = .85 + gesture * (.92 - .19*(i%3) + .07*beat - .12*pulse);
        o.reach = .05 + gesture * (.18 + .07*(i%3) + .09*pulse);
        if (i === 5) {
          o.reach = .045 + .085*gesture;
          o.handY = .86 + .085*gesture;
        }
        if (!o.calm) {
          // Reach through an arc, with a shoulder follow-through. The far
          // observer keeps their hands down and acknowledges with a nod.
          const sweep = 4*(call*(1-call)+lower*(1-lower));
          if (i !== 5) o.reach += .18*sweep;
          o.twist = -lead*(.16*gesture+.09*sweep);
          if (i===5) {
            const lane=ramp((at-2)/.63)*(1-ramp((at-4.1)/.68));
            o.turn += side*.84*lane;
            o.nod += .19*pulse-.09*lane;
            o.twist = side*.15*gesture;
          }
          if (i===1 || i===4) {
            const acknowledge = ramp((at-3.59-.11*i)/.49)*(1-ramp((at-4.25-.11*i)/.38));
            o.handY -= .27*acknowledge;
            o.reach += .059*acknowledge;
          }
        }
      } else if (id === "check" || id === "marshal" || id === "debrief") {
        const path = WALK[id][i], tablet = o.prop === "tablet";
        if (path) {
          if (id === "marshal" && i === 0 && d > 5.289)
            stride(o,d-5.289,6.364,21,-lead,0,0,.15,.15);
          else {
            const length = id === "marshal" && i === 0 ? 5.289 : path;
            stride(o,d,length,Math.ceil(Math.abs(length)/.31),lead,0,0,.15,.15);
          }
          // Convert the diagonal route to foot-local cross travel.
          if (id==="check" && i<2) {
            const cross = mirror/9;
            o.steps[0] += cross*o.steps[2];
            o.steps[3] += cross*o.steps[5];
          }
          if (!tablet) o.swing = .085 * (o.steps[1]-o.steps[4]) / .056;
        }
        const work = ramp(o.crouch/.32), signal = ramp((o.handY-.85)/.55);
        const look = id === "check" ? ramp((t-2.25-REACT[i])/.54) : ramp((t-8.96-REACT[i])/.64);
        o.turn = lead*(.23*look + .064*beat - .11*work);
        o.nod = tablet ? .29 - .21*look + .05*beat : .15 - .16*look + .04*beat;
        o.transfer = lead*(.026*work + .015*beat);
        if (!tablet) {
          o.signalArm = lead; o.relax = signal;
          o.offset = lead*.062*work;
        }
      } else if (o.prop === "tablet") {
        if (id === "inspect") stride(o, d, 5.212, 16, lead, 0, .055 * lead, .13, .145);
        o.nod = .31 + .045 * beat;
      }
      if (id==="check" && i===3) {
        pivot(o,t,2.32,2.90,-3.142,1.19-2*Math.PI,mirror,.15);
        pivot(o,t,4,4.78,1.19-2*Math.PI,-1.571-2*Math.PI,mirror,.15);
      }
      // Preserve the split stance at the end of the tablet walk.
      if (id==="inspect" && i===4) {
        pivot(o,t,10.2,10.73,.489,1.571,mirror,.145,.055*mirror);
        if (t>=10.2 && !o.calm) o.twist=.121*.11*mirror/.45;
      }
      if (id==="debrief" && i===2) pivot(o,t,9.6,10.06,-1.997,3.142-2*Math.PI,mirror,.15);
      if (id==="debrief" && i===0) pivot(o,t,9.9,10.39,.627,1.571,mirror,.15);
      if (id==="marshal" && i===0) {
        pivot(o,t,3.4,3.92,.268,-1.1,mirror,.15);
        // Face down the aisle before moving. Rotating while travelling
        // pulled the planted feet around the car instead of along the path.
        if (t>=3.92 && t<5.2) {
          const scan = (o.yaw + 1.1*mirror)*(1-ramp((t-4.91)/.29));
          o.yaw = -1.1*mirror;
          o.turn += scan;
          o.twist += .45*scan;
        }
        pivot(o,t,5.2,5.9,-1.1,-3,mirror,.15);
        pivot(o,t,8.8,9.39,-3,-1.571,mirror,.15);
      }
      if (id==="marshal" && i===1) pivot(o,t,7.9,8.49,.087,1.571,mirror,.15);
      if (id==="marshal" && i===2) pivot(o,t,9.4,9.89,-.559,-1.571,mirror,.15);
      if (o.calm || id==="pit") return;
      if (o.feet && !o.footYaw && !o.brace) {
        // The forward foot pairs with the opposite arm. Weight settles
        // over the supporting hip as the other boot leaves the floor.
        const free = 1-ramp(o.crouch/.15);
        const gait = Math.max(-1,Math.min(1,(o.steps[2]-o.steps[5])/.45))*free;
        const shift = (o.steps[4]-o.steps[1])/.056*free;
        o.transfer += .024*shift;
        o.twist += .121*gait;
        if (o.prop==="none" && id!=="pushout") {
          o.swing = -.108*gait;
          o.offset += .015*shift;
        }
      }
      if (o.inspect) o.twist += lead*(.07+.022*i)*o.roll;
      if (id==="marshal" || id==="check" || id==="debrief") {
        o.open = o.relax;
        const arc = o.relax*(1-o.relax);
        o.reach += .13*arc*4;
        o.twist -= lead*.105*o.relax;
      }
    }
    /** Every member of clip `id` at clip time t, into `out` (preallocated).
     *  side -1 mirrors a garage clip across the bay (the lane runs the other way);
     *  `seconds` drives the hand calls, which `calm` (reduce motion) stills. */
    // Start walking sooner along the existing side aisles. Preserve every
    // arrival mark. Head and hand channels stay on the garage clock.
    function routeTime(id,i,t) {
      if (id==="check" && i===3 && t>=2.9 && t<4) {
        // Keep the existing aisle and arrival mark. Spend more time at
        // walking speed rather than sprinting halfway through the move.
        const u=(t-2.9)/1.1, a=.17;
        const q=(u<a ? .5*u*u/a : u>1-a ? 1-a-.5*(1-u)*(1-u)/a : u-.5*a)/(1-a);
        return 3.05+.95*Math.acos(1-2*Math.min(1,Math.max(0,q)))/Math.PI;
      }
      if (id==="marshal") {
        if (i===1 && t<7.9) return 6.65 + 1.25*Math.max(0,(t-3.05)/4.85);
        if (i===0 && t<3.4) return 1.85 + 1.55*Math.max(0,(t-.3)/3.1);
        if (i===0 && t>=5.9 && t<8.8) return 7.65 + 1.15*(t-5.9)/2.9;
        if (i===2 && t<9.4) return 8.65 + .75*Math.max(0,(t-8.04)/1.36);
      }
      if (id==="debrief") {
        if (i===0 && t<9.9) return 8.75 + 1.15*Math.max(0,(t-7.25)/2.65);
        if (i===1 && t<9.6) return 8.75 + .85*Math.max(0,(t-8.06)/1.54);
        if (i===2 && t<9.6) return 8.85 + .75*Math.max(0,(t-8.38)/1.22);
      }
      return t;
    }
    function sample(id, t, side = 1, out = actors(), seconds = t, calm = false) {
      const clip = keys(id);
      if (!clip) return 0;
      const s = side < 0 ? -1 : 1, list = clip.actors;
      for (let i = 0; i < list.length && i < out.length; i++) {
        const a = list[i], c = a.ch, o = out[i];
        // The tablet carrier has over five metres to cover. Start along the
        // same clear aisle earlier, retaining the inspection and turn marks.
        const travel = id === "inspect" && a.prop === "tablet" && t < 10.2
          ? 8.85 + 1.35 * Math.max(0, (t - 6.4) / 3.8) : routeTime(id,i,t);
        o.x = s * value(c.x, travel, a.lin); o.z = value(c.z, travel, a.lin); o.yaw = s * value(c.yaw, travel, a.lin);
        // Leave a shoulder-width aisle for the tablet carrier.
        if (id === "debrief" && i === 3) o.x -= .42 * s;
        // These two exported yaw intervals cross the +/-pi boundary.
        if (id==="debrief" && i===2 && t>9.6)
          o.yaw = s*(-1.997 + (3.142-2*Math.PI+1.997)*ramp((t-9.6)/.46));
        if (id==="check" && i===3 && t<4) {
          const u = ramp((t-2.32)/.58);
          o.yaw = s*(-3.142+(1.19-2*Math.PI+3.142)*u);
        }
        if (id==="check" && i===3 && t>=4) o.yaw -= s*2*Math.PI;
        if (id==="marshal" && i===0 && t>=5.9 && t<8.8)
          o.yaw = s * -3;
        o.walkDistance = value(c.walk, travel, a.lin);
        let action = t;
        const gunner = id==="pit" && a.prop==="gun";
        const delay = gunner && !calm ? RELEASE[(i-2)/2] : 0;
        if (gunner && t>1.848) action = reachClock(t,1.848,2.024,1.848+delay,2.098+delay);
        // Let the trailing pusher regain balance before signalling. Rejoin
        // the clip during the hold and lower the hand ahead of the lead.
        if (id === "pushout" && i === 1 && !calm && t >= 4.2)
          action = t < 5.4 ? reachClock(t,4.2,4.7,4.37,4.96)
            : reachClock(t,6.4,6.8,6.12,6.68);
        if (id === "applause") {
          const up = i < 3 ? 11.17 : 11.47;
          action = reachClock(t, up, up + .05, up - .32, up + .15);
        }
        if (id === "debrief" && (i === 1 || i === 2))
          action = reachClock(t,9.95,10, i===1 ? 9.63 : 9.81, i===1 ? 10.21 : 10.47);
        if (id === "marshal" && i===2) action = reachClock(t,9.75,9.8,9.42,10.14);
        if (id === "marshal" && i===0) action = t<8.8
          ? (t<5.7 ? reachClock(t,3.75,3.8,3.44,3.97) : reachClock(t,6.8,7.2,6.45,7.26))
          : reachClock(t,9.15,9.3,8.97,9.62);
        if (id === "check" && i!==2) {
          const start = i===3 ? 2.4 : 2.6+.30*i;
          action = t<3.8 ? reachClock(t,start,start+.3,start-.23-.06*i,start+.34)
            : i===3 ? (t>4.99 ? 4.6+1.2*Math.min(1,(t-4.99)/.88) : reachClock(t,4.35,4.6,4.32,4.99))
            : reachClock(t,4.2+.3*i,4.6+.3*i,4.11+.27*i,4.78+.32*i);
        }
        o.crouch = value(c.crouch, action, 0); o.lean = value(c.lean, action, 0); o.hipLean = 0;
        o.wave = calm ? 0 : value(c.wave, id === "pushout" ? action : t, 0); o.hold = a.prop === "tablet" ? 1 : value(c.hold, t, 0);
        const waveRate = id === "pit" ? 1.7 : 1.05 + .13*(i%4);
        const w = o.wave * Math.sin(Math.PI * 2 * waveRate * seconds + i * 1.9);
        o.handY = value(c.handY, action, 0) + 0.10 * w; o.reach = value(c.reach, action, 0) + 0.05 * w;
        // Opposite lead feet for the two pushers. Clear on every sample
        // because every clip reuses the same actor records.
        o.brace = id === "pushout" && i < 2 ? (i ? -s : s) * Math.min(1, o.crouch * 10) : 0;
        o.seconds = seconds; o.calm = calm; o.prop = a.prop; o.door = 1;
        performancePose(o, id, i, t, s);
        if (gunner) pitSignal(o,t,delay);
        if (c.grip) {
          // Retrace the two plants in reverse while backing away. Keep
          // a wide split stance through the hold, including reduced motion.
          const lead = (c.x[1]>0 ? s : -s), advance = a.prop==="jack" ? 4.84+o.z : 2.12-Math.abs(o.x);
          stride(o, advance, .68, 2, lead, .035*lead, .133*lead, .151, .207);
          const shift = (o.steps[4]-o.steps[1])/.056;
          if (id==="pushback" && i<2) {
            // Local +X points toward +Z on the positive side of the car.
            // Alternate the support boot while travelling along the wheel.
            // Four 200 ms plants. Distance compensation keeps the support
            // boot fixed even while the car brakes through the last metre.
            const moved = -1.05-o.z, u = Math.max(0,Math.min(2,(t-7.74)/.4));
            const step = Math.min(1,Math.floor(u)), phase = u-step;
            const first = lead>0 ? 3 : 0;
            o.steps[3-first] += lead*(moved-.325*(step+ramp(2*phase-1)));
            o.steps[first] += lead*(moved-.325*(step+ramp(2*phase)));
            o.steps[phase<.5 ? first+1 : 4-first] += .045*Math.abs(Math.sin(2*Math.PI*phase));
          }
          if (!calm) {
            o.transfer = .022*shift;
            o.twist = .08*shift;
            if (a.prop==="none") o.swing = -.08*shift;
          }
        }
        if (c.grip && !calm) {
          o.nod = value(c.nod, action, 0);
          o.turn = s * value(c.turn, action, 0);
          o.transfer += s * value(c.transfer, action, 0);
          o.workSide = Math.sign(o.transfer) * ramp(o.crouch/.28);
          if (a.prop === "none") {
            o.open = (1-value(c.grip, action, 0))*ramp(o.reach/.25);
            o.relax = id==="victory" && (i===1 || i===4) ? 0 : ramp((o.handY-1.18)/.26);
            o.signalArm = o.relax ? (a.ch.x[1]>0 ? s : -s) : 0;
          }
        }
        // Retarget the authored reach to the equipment's fixed handles.
        // A loaded pair of hands cannot counter-swing with the footsteps.
        o.tool = id==="coldstart" && i===0 ? "starter" :
          (id==="coldstart" && i===1 || id==="cooling" && i<2) ? "blower" :
          (id==="practice" && i===3 || id==="cooling" && i===2) ? "sensor" : null;
        if (o.tool) {
          o.hold = 1;
          o.swing = o.open = o.offset = 0;
          const work = ramp((o.reach-.12)/.32);
          o.handY += (.97-o.handY)*(1-work);
          if (o.tool==="starter") {
            // Turn the same 68 cm walk onto the gearbox centreline.
            o.z = -3.84-(Math.abs(o.x)-1.44);
            o.x = 0*s;
            o.yaw = 0;
            o.prop = "gun";
            o.reach = .31+.24*work;
          } else if (o.tool==="blower") {
            // Leave room between the long outlet and the brake duct.
            o.x += .208*Math.sign(o.x);
            o.reach = .31+.04*o.reach;
          } else o.prop = "tablet";
        }
        if (id==="tyrepull" && i<4) {
          o.swing = o.open = o.offset = 0;
          o.hold = 1;
        }
        if (o.prop === "tablet") {
          // Follow the sternum while bending. Ease through the clearance
          // limit so both palms and the case stay on the same trajectory.
          const clearance = .264 + .83*o.lean, delta = o.reach-clearance;
          o.reach = clearance + .5*(delta+Math.sqrt(delta*delta+.0016));
        }
        o.radio = o.prop === "tablet" ? "engineer" :
          (id==="coldstart" && i===2 || id==="qualifying" && i===0 || id==="doublebay" && i===2 ||
           id==="debrief" && i===3 || id==="sendoff" && i===2 || id==="pushout" && i===2) ? "chief" : null;
        o.ear = o.listen = 0;
        // The rear observer listens upright, with the elbow closer to the body.
        o.closeGrip = id==="debrief" && o.radio==="chief";
        if (!calm && id!=="pit") {
          const lead = (i%2 ? -1 : 1)*s;
          const at = t - .083*i;
          // Attention leads the hands, then settles as the job finishes.
          if (o.radio==="engineer") {
            const u=t-(id==="check"?2.14:id==="inspect"?9.71:9.32);
            const glance=ramp(u/.37)*(1-ramp((u-1.02)/.52));
            o.turn += lead*.44*glance;
            o.nod += -.22*glance+.095*ramp((u-.49)/.23)*(1-ramp((u-.72)/.32));
            o.transfer += lead*.014*glance;
          } else if (o.radio==="chief") {
            const u=at-(id==="sendoff"?3.67:id==="debrief"?8.65:2.18);
            o.ear = c.grip ? (c.x[1]>0 ? s : -s) : o.signalArm ? -o.signalArm : lead;
            o.listen = c.grip ? o.relax : ramp(u/.53)*(1-ramp((u-.98-.04*i)/.54));
            o.nod += .13*o.listen;
            o.turn += lead*.27*ramp((u+.21)/.4)*(1-ramp((u-1.2)/.63));
          } else if (id==="inspect") {
            const u=at-9.88-.065*i;
            const check=ramp(u/.31)*(1-ramp((u-.44)/.36));
            o.turn += lead*.26*check;
            o.offset += lead*.043*check;
            o.swing += lead*.045*check;
          } else if (id==="sendoff") {
            const u=at-4.05-.12*(i%3);
            const release=ramp(u/.23)*(1-ramp((u-.3)/.37));
            o.reach += .071*release;
            o.handY -= .092*release;
          }
        }
      }
      return Math.min(list.length, out.length);
    }
    // PROPS, member-local (+z forward). The jack's handle is a unit span drawn
    // from the hands to its pivot, so a pump is the hands moving, not a mesh.
    // Garage-only hardware. Coordinates are in the operator's frame, +Z
    // forward. Both grips share a transverse axis at the two wrist targets.
    function supportGear(mesh, paint, accent) {
      const dark=[.043,.048,.057], steel=[.45,.49,.54], rim=[.15,.17,.20];
      const yellow=[1,.73,.09], tyre=[.076,.082,.09];
      // Both axles instance one wheel pair. A contrasting lug shows rotation.
      const axle = mesh(a => {
        for (const s of [-1, 1]) {
          tube(a,[s*.25,0,0],[s*.318,0,0],.068,dark,8);
          tube(a,[s*.319,0,0],[s*.325,0,0],.033,steel,6);
          tube(a,[s*.325,.021,0],[s*.327,.021,0],.007,accent,4);
        }
      });
      const trolley=mesh(a=>{
        // Four casters and the welded lower cradle.
        for (const s of [-1,1]) {
          for (const z of [.575,1.16]) {
            block(a,s*.258,.129,z,.024,.051,.034,rim);
          }
          block(a,s*.284,.178,.868,.034,.034,.365,paint);
          tube(a,[s*.268,.189,.528],[s*.268,1.045,.425],.019,steel,6);
          tube(a,[s*.268,1.045,.425],[s*.148,1.045,.425],.031,dark,8);
        }
        tube(a,[-.16,1.045,.425],[.16,1.045,.425],.019,paint,6);
        for(const z of [.585,1.15])block(a,0,.183,z,.31,.025,.036,steel);
        // Turn an open-centre slick profile. A shared ring at each edge
        // keeps both tyres compact while giving the shoulders a bevel.
        function wheel(y,band) {
          const n=20;
          let last;
          for(const [r,h,col] of [[.213,0,dark],[.327,.006,tyre],[.358,.036,tyre],
            [.358,.243,dark],[.342,.269,tyre],[.320,.276,band],[.299,.276,band],
            [.287,.276,tyre],[.218,.276,dark],[.208,.267,steel],[.208,0,rim]]){
            const k=a.mat.length;
            for(let i=0;i<n;i++){
              const u=2*Math.PI*i/n,x=Math.cos(u),z=Math.sin(u);
              const ny=h===.276?1:h<=.006?-.86:h===.269?.67:h===.036?-.45:0;
              const radial=Math.sqrt(1-ny*ny)*(r<.215?-1:1);
              a.pos.push(x*r,y+h,.868+r*z);a.nrm.push(x*radial,ny,z*radial);
              a.col.push(...col);a.mat.push(0);
              if(last!==undefined){
                const j=(i+1)%n;
                a.idx.push(last+i,k+i,k+j,last+i,k+j,last+j);
              }
            }
            last=k;
          }
        }
        wheel(.208,yellow);wheel(.486,yellow);
        tube(a,[0,.642,.868],[0,.736,.868],.073,rim,10);
        tube(a,[0,.737,.868],[0,.75,.868],.039,steel,8);
        for(let i=0;i<8;i++){
          const u=i*Math.PI/4;
          tube(a,[0,.689,.868],[.214*Math.cos(u),.739,.868+.214*Math.sin(u)],.019,rim,4);
        }
        block(a,0,.19,1.218,.182,.042,.012,accent);
      });
      const cooler=mesh(a=>{
        // Battery pack, rubberised hand rails, intake grille and outlet.
        block(a,0,-.126,.018,.124,.052,.116,dark);
        block(a,0,-.152,.018,.127,.013,.117,accent);
        for(const s of [-1,1]){
          tube(a,[s*.133,0,0],[s*.262,0,0],.028,dark,8);
          tube(a,[s*.257,0,0],[s*.272,0,0],.034,paint,8);
        }
        tube(a,[0,0,-.115],[0,0,.102],.161,paint,16);
        tube(a,[0,0,-.122],[0,0,-.104],.164,rim,16);
        tube(a,[0,0,-.126],[0,0,-.123],.143,dark,16);
        tube(a,[0,0,.10],[0,0,.145],.142,accent,16);
        tube(a,[0,0,.143],[0,0,.273],.103,rim,12);
        tube(a,[0,0,.272],[0,0,.305],.11,dark,12);
        tube(a,[0,0,.305],[0,0,.307],.085,[.016,.019,.023],12);
        for(let i=-2;i<=2;i++){
          const y=i*.048,w=Math.sqrt(.142*.142-y*y);
          block(a,0,y,-.15,w,.004,.004,steel);
        }
        block(a,0,.16,-.018,.067,.011,.049,dark);
        for(let i=0;i<3;i++)block(a,.03*(i-1),.173,-.02,.009,.003,.019,i===2?yellow:[.17,.85,.56]);
      });
      const rotor=mesh(a=>{
        tube(a,[0,0,-.144],[0,0,-.13],.038,steel,8);
        for(let i=0;i<5;i++){
          const ang=i*2*Math.PI/5, c=Math.cos(ang),s=Math.sin(ang),k=a.mat.length;
          for(const [x,y] of [[.024,-.011],[.026,.013],[.115,.052],[.134,.014]]){
            a.pos.push(c*x-s*y,s*x+c*y,-.136);a.nrm.push(0,0,-1);
            a.col.push(...(i===0?yellow:rim));a.mat.push(0);
          }
          a.idx.push(k,k+1,k+2,k,k+2,k+3);
        }
      });
      // Only the desktop dense build needs the two additional tools. A
      // failed upload falls back through the normal crew build transaction.
      const dense = ex && ex("isDetail");
      const fieldKit = dense && mesh(a => {
        // Foam-lined instrument case, team lid, corner guards and two latches.
        block(a,0,-.045,0,.176,.081,.094,dark);
        block(a,0,.049,0,.178,.018,.095,paint);
        block(a,0,.025,0,.179,.006,.096,accent);
        for(const sign of [-1,1]) {
          block(a,.114*sign,.013,.098,.019,.034,.006,steel);
          block(a,.182*sign,0,0,.009,.028,.066,rim);
          for(const z of [-.08,.08]) block(a,.17*sign,-.11,z,.013,.019,.02,steel);
        }
        block(a,0,-.043,.097,.05,.013,.002,yellow);
      });
      const camera = dense && mesh(a => {
        // Two-hand camera cage. The optical axis is local +Z.
        block(a,0,0,0,.092,.062,.046,dark);
        block(a,0,.067,0,.035,.014,.032,rim);
        block(a,0,-.006,-.048,.064,.041,.004,[.08,.17,.19]);
        block(a,0,-.044,0,.149,.009,.014,steel);
        for(const sign of [-1,1]) tube(a,[sign*.145,-.062,0],[sign*.145,.058,0],.019,dark,8);
        tube(a,[0,0,.045],[0,0,.154],.053,rim,12);
        tube(a,[0,0,.081],[0,0,.116],.057,dark,12);
        tube(a,[0,0,.147],[0,0,.154],.058,accent,12);
        tube(a,[0,0,.154],[0,0,.164],.049,[.027,.066,.085],12);
        block(a,.066,.055,.048,.009,.004,.004,[1,.08,.04]);
      });
      // A padded roll with two woven cinch straps. Both ends sit
      // inside the gloves, with the loose flap below the grip line.
      const blanket = mesh(a => {
        tube(a,[-.22,0,0],[.22,0,0],.077,dark,10);
        block(a,0,-.079,.012,.20,.027,.062,rim);
        for(const side of [-1,1]){
          const x=side*.126;
          tube(a,[x-.018,0,0],[x+.018,0,0],.082,accent,10);
          block(a,x,-.08,.013,.018,.03,.065,paint);
        }
      });
      return {trolley,axle,cooler,rotor,blanket,staff:actors(2),watch:actors(dense ? 12 : 2),fieldKit,camera};
    }

    // Seconds of the first radio cue. Other departments react in sequence.
    const calls = {cooling:8.05, jackin:7.94, releasepit:.82, tyrepull:1.07,
      coldstart:.51, practice:8.13, qualifying:.92, wingtrim:2.04, repair:7.9,
      rainchange:7.32, pushback:6.86, scales:7.16, doublebay:1.23, victory:10.61, retirement:13.28};
    // Fixed aisle marks in the clip's mirrored frame, facing the work zone.
    const marks = [[-3.29,-1.32,1.06], [-3.24,.78,1.81], [2.66,-3.55,-.69], [-1.8,-3.58,.47],
      [-3.29,3.68,2.22], [-3.39,-.23,1.08], [1.56,-3.66,-.41], [-3.39,-2.38,.67],
      [-3.31,1.94,1.95], [-2.82,-3.19,.62], [.51,-4.13,-.24], [.78,-5.31,-.35]];
    function watchCrew(body,p,gfx,id,t,side,calm,opts) {
      if (!p || !p.watch || !Number.isFinite(calls[id])) return 0;
      const mirror = side < 0 ? -1 : 1;
      const win = id === "victory", caution = id === "retirement" || id === "repair";
      const count=win ? p.watch.length : Math.min(8,p.watch.length);
      for(let i=0;i<count;i++) {
        const a=p.watch[i], mark=marks[i], sign=(i%2 ? -1 : 1)*mirror;
        const radio=i===0 || i===4, screen=i===1 || i===7, film=i===2, kit=i===3;
        const u=t-calls[id]-.19*i-.17*(i%3);
        const focus=calm ? 0 : ramp((u+.36)/.52)*(1-ramp((u-1.43)/.8));
        const answer=calm ? 0 : ramp((u-.28)/.43)*(1-ramp((u-(win?2.2:.91))/.64));
        const breathe=calm ? 0 : Math.sin(t*(1.41+.074*i)+2.13*i);
        a.x=mirror*mark[0]; a.z=mark[1]; a.yaw=mirror*mark[2];
        a.seconds=t; a.calm=calm; a.perform=!calm;
        a.feet=a.steps;
        a.steps[0]=.182; a.steps[3]=-.182; a.steps[1]=a.steps[4]=.08;
        a.steps[2]=sign*.095; a.steps[5]=-a.steps[2];
        a.prop=screen || film ? "tablet" : "none";
        a.radio=radio ? "chief" : screen || film ? "engineer" : "";
        a.ear=radio ? sign : 0; a.listen=radio ? focus : 0;
        a.transfer=sign*(.013*breathe+.026*focus);
        a.crouch=(kit ? .066 : .031)+.006*breathe+.014*answer;
        a.lean=(kit ? .11 : .036)+.042*focus;
        a.turn=sign*(.094*breathe+(film ? 0 : .31*(1-focus)));
        a.twist=.26*a.turn;
        a.nod=(screen ? .48*(1-focus) : caution ? .18 : .05)+.10*answer+.018*breathe;
        // Keep the kit low and steady. Raise the camera to frame a shot,
        // and lower the data slate to watch the chief's signal.
        const signal=!screen && !film && !kit && !radio && !caution;
        a.signalArm=signal ? sign : 0; a.relax=signal ? 1 : 0;
        a.open=signal ? answer : 0;
        a.handY=(screen ? 1.22-.18*focus : film ? 1.06+.38*focus : kit ? .96 :
          .861+(signal ? (win ? .86 : i===5 ? .5 : .31)*answer : 0))+.008*breathe;
        a.reach=screen ? .397 : film ? .413-.078*focus : kit ? .383 : .108+(signal ? .321*answer : 0);
        GarageCrewMotion.draw(body,gfx,a.x,a.z,a.yaw,a,12+i,opts);
        if(screen || film || kit) {
          const pitch=screen ? .51+.2*focus : film ? .38-.26*focus : 0;
          const m=place(p.m,a.x+Math.sin(a.yaw)*a.reach,a.handY,a.z+Math.cos(a.yaw)*a.reach,a.yaw,pitch);
          gfx.draw(screen ? p.tablet : film ? p.camera : p.fieldKit,m,opts);
        }
      }
      return count;
    }

    // A staggered arrival after the car settles, reversed before departure.
    function support(body,p,gfx,id,t,side,calm,opts) {
      if(!p || !p.staff || (id!=="inspect" && id!=="check" && id!=="pushout" && id!=="sendoff"))return 0;
      const mirror=side<0?-1:1, enter=id==="inspect";

      for(let i=0;i<2;i++){
        const a=p.staff[i], sign=(i && enter?1:-1)*mirror;
        // Rest marks keep 0.8 m from every camera rig (DOLLY runs down one side aisle, STEADICAM the other):
        // the blower works the far side of a departure, and SEND-OFF's trolley starts nearer the car.
        const rest=i ? (enter?3.32:3.42) : id==="sendoff" ? 3.61 : 3.91, path=i ? rest-1.92 : rest-2.79;
        const start=enter?(i?8.94:8.41):id==="pushout"?(i ? .10:.32):id==="check"?(i?1.64:1.23):(i?1.89:1.54);
        const u=ramp((t-start)/(i?1.52:1.83)), near=enter?u:1-u;
        const work=enter?ramp((t-10.22)/.56):1-ramp((t-start+.28)/.52);
        const travel=path*near;
        a.x=sign*(rest-travel);
        a.z=i ? (enter?-.58:id==="check"?-.68:.02) : id==="sendoff"?1.71:3.06;
        a.yaw=-sign*Math.PI/2;
        a.seconds=t;a.calm=calm;a.prop="none";a.hipLean=0;
        stride(a,travel,path,i?6:4,sign,0,sign*.075,.166,.188);
        const weight=(a.steps[4]-a.steps[1])/.056;
        a.perform=!calm;
        a.transfer=calm?0:.033*weight;
        // Let the operator sink into the lift and recover under the tool.
        const effort=calm?0:4*work*(1-work);
        a.workSide=sign*effort;
        a.load=i ? effort : 4*u*(1-u);
        a.open=0;
        a.twist=calm?0:.042*weight;
        a.crouch=i ? .038+.164*work+.036*effort:.026+.018*a.load;
        a.lean=i ? .08+.126*work+.024*effort:.105+.046*u*(1-u)*4;
        a.nod=i ? .16+.089*work:.16+.08*near;
        a.turn=calm?0:sign*(i ? .24*(1-near):-.52*(1-4*u*(1-u)));
        a.reach=i ? .366+.126*work:.425;
        a.handY=i?1.037-.185*work+(calm?0:.017*Math.sin(5.1*t)*work):1.045;
        GarageCrewMotion.draw(body,gfx,a.x,a.z,a.yaw,a,i+8,opts);
        if (!i) {
          put(p,gfx,p.trolley,a.x,0,a.z,a.yaw,null,opts);
          // Distance drives roll in either aisle, including reverse playback.
          const angle = travel / .068;
          for (let j = 0; j < 2; j++) {
            const offset = j ? 1.16 : .575;
            gfx.draw(p.axle, place(p.m, a.x - sign * offset, .068, a.z, a.yaw, angle), opts);
          }
        } else {
          const angle=.24-.085*work+(calm?0:.05*Math.sin(3.7*t)*work);
          const m=place(p.m,a.x-sign*a.reach,a.handY,a.z,a.yaw,angle);
          gfx.draw(p.cooler,m,opts);
          // Rotate just the blades about local +Z. Keep both grips fixed.
          // Integrate a linear motor ramp. Spin up on arrival, coast down
          // on release. The angle depends only on clip time, even on seek.
          const elapsed = Math.max(0, t - (enter ? 10.15 : start));
          const rampTime = enter ? .32 : .42;
          const run = Math.min(elapsed, rampTime);
          const coast = run * (1 - .5 * run / rampTime);
          const spin = calm ? 0 : 19 * (enter ? elapsed - coast : Math.min(t, start) + coast);
          blades(p,gfx,m,spin,opts);
        }
      }
      return 2;
    }
    function blades(p,gfx,m,spin,opts) {
      const c=Math.cos(spin),s=Math.sin(spin);
      for(let k=0;k<3;k++){
        const x=m[k],y=m[k+4];
        m[k]=x*c+y*s;m[k+4]=y*c-x*s;
      }
      gfx.draw(p.rotor,m,opts);
    }

    // Assemble hand tools from the existing garage uploads. The X axis is
    // the grip line so pitching the tool never moves the two hand sockets.
    function handTool(p,gfx,a,x,z,t,calm,opts) {
      const y=a.handY, m=p.m;
      if (a.tool==="blower") {
        const load=ramp((a.reach-.314)/.014);
        place(m,x,y,z,a.yaw,.56-.11*load);
        gfx.draw(p.cooler,m,opts);
        // The motor runs steadily through the work stroke, even after a seek.
        blades(p,gfx,m,calm ? 0 : 21*t,opts);
      } else if (a.tool==="starter") {
        const pitch=.56-.23*ramp((a.reach-.31)/.24);
        place(m,x,y,z,a.yaw,pitch);
        for(let j=0;j<3;j++) { m[j]*=1.85; m[4+j]*=1.23; }
        gfx.draw(p.gun,m,opts);
        const c=Math.cos(pitch),s=Math.sin(pitch);
        spanTo(p,gfx,x,z,a.yaw,0,y-.27*s,.27*c,0,y-.72*s,.72*c,null,opts);
      } else {
        // The thermal probe mounts on the back of its telemetry display.
        const pitch=.81+.29*a.nod;
        place(m,x,y,z,a.yaw,pitch);
        gfx.draw(p.tablet,m,opts);
        for(let j=0;j<3;j++) {
          m[12+j]+=.061*m[8+j];
          m[j]*=.53; m[4+j]*=.42; m[8+j]*=.61;
        }
        gfx.draw(p.gun,m,opts);
      }
    }

    function createProps(gfx, stripe, paint) {
      return GarageCrewDraw.uploadMeshes(gfx, upload => buildProps(upload, stripe, paint));
    }
    function buildProps(upload, stripe, paint) {
      const GUN = [0.10, 0.10, 0.11], ALLOY = [0.62, 0.63, 0.66], RED = [0.72, 0.12, 0.08], RUBBER = [0.035, 0.035, 0.04];
      const mesh = (build) => { const a = acc(); build(a); return upload(a); };
      const gun = mesh((a) => {
        block(a, 0, 0, .02, .055, .07, .10, GUN);                        // body
        block(a, 0, -.09, -.03, .028, .055, .03, GUN);                   // grip
        tube(a, [0, 0, .11], [0, 0, .30], .04, ALLOY, 8);                // socket
        block(a, 0, .075, 0, .03, .008, .06, stripe);
      });
      const tablet = mesh((a) => {
        // Centre of the case is the two-hand grip. The operator sees -Z.
        const polymer=[.062,.076,.092], edge=[.19,.22,.25], glass=[.024,.052,.078];
        block(a,0,0,0,.134,.087,.011,polymer);
        block(a,0,0,-.011,.116,.071,.001,glass);
        for (const side of [-1,1]) {
          block(a,side*.131,0,0,.007,.076,.016,RUBBER);
          block(a,0,side*.084,0,.114,.003,.012,edge);
        }
        // Flush pixels, two triangles each. Avoid boxes for screen graphics.
        function strip(x,y,w,h,col) {
          const i=a.pos.length/3;
          for (const [u,v] of [[x,y],[x,y+h],[x+w,y+h],[x+w,y]]) {
            a.pos.push(u,v,-.0125); a.col.push(...col); a.nrm.push(0,0,-1); a.mat.push(0);
          }
          a.idx.push(i,i+1,i+2,i,i+2,i+3);
        }
        strip(-.105,.049,.21,.011,stripe);
        for(let i=0;i<4;i++) {
          strip(-.104,-.052+i*.024,.028,.012,ALLOY);
          strip(-.068,-.052+i*.024,.062+.021*((i*3)%4),.012,i===1?[.98,.55,.11]:[.12,.73,.68]);
        }
        block(a,0,0,.012,.044,.035,.002,edge);
        block(a,0,0,.015,.033,.027,.002,polymer);
        block(a,0,.055,.012,.078,.005,.001,stripe);
      });
      const base = mesh((a) => {                                         // the jack's wheels and frame
        for (const x of [-.17, .17]) tube(a, [x - .04, .07, 1.12], [x + .04, .07, 1.12], .07, RUBBER, 10);
        tube(a, [-.17, .07, 1.12], [.17, .07, 1.12], .02, ALLOY, 6);
        block(a, 0, .12, 1.12, .06, .06, .05, RED);
      });
      const saddle = mesh((a) => {
        block(a, 0, 0, 0, .2, .04, .09, RED);
        tube(a, [0, -.04, -.06], [0, -.14, -.16], .028, RED, 6);
      });
      const span = mesh((a) => tube(a, [0, 0, 0], [0, 1, 0], .026, ALLOY, 8));
      return { ...(paint ? supportGear(mesh,paint,stripe) : {}), gun, tablet, base, saddle, span, m: new Float32Array(16), w: new Float32Array(16) };
    }
    function freeProps(p, gfx) {
      if (!p) return 0;
      for (const k of ["gun", "tablet", "base", "saddle", "span"]) gfx.freeMesh(p[k]);
      if(p.staff){
        for(const k of ["cooler","trolley","axle","rotor","blanket"])gfx.freeMesh(p[k]);
        if(p.camera) { gfx.freeMesh(p.camera); gfx.freeMesh(p.fieldKit); return 12; }
        return 10;
      }
      return 5;
    }
    function put(p, gfx, mesh, x, y, z, yaw, parent, opts) {
      const m = place(p.m, x, y, z, yaw);
      gfx.draw(mesh, parent ? mul(p.w, parent, m) : m, opts);
    }
    // A unit +y tube stretched from a to b (member-local points turned by yaw).
    function spanTo(p, gfx, ox, oz, yaw, ax, ay, az, bx, by, bz, parent, opts) {
      const c = Math.cos(yaw), s = Math.sin(yaw), m = p.m;
      const x0 = ox + c * ax + s * az, z0 = oz - s * ax + c * az, x1 = ox + c * bx + s * bz, z1 = oz - s * bx + c * bz;
      const dx = x1 - x0, dy = by - ay, dz = z1 - z0, d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6, h = Math.sqrt(dx * dx + dz * dz);
      // Columns: an x axis across the span, the span itself (length d) and their cross.
      const ux = h > 1e-6 ? -dz / h : 1, uz = h > 1e-6 ? dx / h : 0;
      m[0] = ux; m[1] = 0; m[2] = uz; m[3] = 0; m[4] = dx; m[5] = dy; m[6] = dz; m[7] = 0;
      m[8] = (-uz * dy) / d; m[9] = (uz * dx - ux * dz) / d; m[10] = (ux * dy) / d; m[11] = 0;
      m[12] = x0; m[13] = ay; m[14] = z0; m[15] = 1;
      gfx.draw(p.span, parent ? mul(p.w, parent, m) : m, opts);
    }
    /** Draw clip `id` at clip time t: bodies on GarageCrewMotion rig `body`,
     *  props on `props`. `parent` (a 4x4, or null for bay metres) places the
     *  whole crew — the in-race stop passes the car's grounded basis; `lift`
     *  raises the jack saddles with the car. Returns the members drawn. */
    function draw(body, props, gfx, id, t, side, seconds, calm, opts, parent = null, lift = 0) {
      const out = body.choreo || (body.choreo = actors(12)), n = sample(id, t, side, out, seconds, calm);
      body.parent = parent;
      opts = GarageCrewMotion.coBag(gfx, opts);   // the props join runs too (#14451)
      for (let i = 0; i < n; i++) {
        const a = out[i];
        GarageCrewMotion.draw(body, gfx, a.x, a.z, a.yaw, a, i, opts);
        if (!props || a.hold < 0.5) continue;
        if (id === "pit" && a.prop === "gun" && a.open > 0) {
          // Only the race release breaks the two-handed grip. Follow the
          // low glove, 22 cm from centre less the gun's 13.5 cm grip inset.
          const arm = a.signalArm, x = -.085*arm*a.open, z = a.reach-arm*a.swing;
          const cos = Math.cos(a.yaw), sin = Math.sin(a.yaw);
          put(props, gfx, props.gun, a.x+cos*x+sin*z, a.handY-arm*a.offset, a.z-sin*x+cos*z, a.yaw, parent, opts);
          continue;
        }
        const c = Math.cos(a.yaw), s = Math.sin(a.yaw), hx = a.x + s * a.reach, hz = a.z + c * a.reach;
        if (id==="tyrepull" && i<4 && props.blanket) {
          const grip=ramp((t-(i===0 ? 1.09 : i===1 ? 1.29 : i===2 ? 1.74 : 1.96))/.37);
          // Stay on the tyre until the hands arrive, then follow the lift.
          const x=(side<0 ? -1 : 1)*(i===0 || i===3 ? .89 : -.89);
          const m=place(props.m,x+(hx-x)*grip,.50+(a.handY-.50)*grip,hz,a.yaw,.3*grip);
          gfx.draw(props.blanket,m,opts);
        } else if (a.tool && props.cooler && !parent) handTool(props,gfx,a,hx,hz,t,calm,opts);
        else if (a.prop === "gun") put(props, gfx, props.gun, hx, a.handY, hz, a.yaw, parent, opts);
        else if (a.prop === "jack") {
          put(props, gfx, props.base, a.x, 0, a.z, a.yaw, parent, opts);
          put(props, gfx, props.saddle, a.x + s * 1.34, 0.21 + lift, a.z + c * 1.34, a.yaw, parent, opts);
          spanTo(props, gfx, a.x, a.z, a.yaw, 0, a.handY, a.reach, 0, 0.14, 1.12, parent, opts);
        } else if (a.prop === "tablet") {
          const pitch = .27 + .39*ramp((1.4-a.handY)/.34) + .26*a.nod;
          const m = place(props.m,hx,a.handY,hz,a.yaw,pitch);
          gfx.draw(props.tablet,parent ? mul(props.w,parent,m) : m,opts);
        }
      }
      body.parent = null;
      return n + (parent ? 0 : support(body,props,gfx,id,t,side,calm,opts) + watchCrew(body,props,gfx,id,t,side,calm,opts));
    }
    return Object.freeze({ sample, createProps, freeProps, draw });
  }
  const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  // The samples ride js/garage/garage-data.js (LAZY_RACE), unpacked on first use. Until it lands a
  // rig is not ready (null) and its angle plays the "cut" cameras (shotsFor's fallback).
  const _rigs = {};
  function rigData(id) {
    if (typeof id !== "string" || !Object.prototype.hasOwnProperty.call(RIGS, id)) return null;
    if (_rigs[id]) return _rigs[id];
    const src = RIGS[id];
    if (!src) return null;
    const rig = { label: src.label, n: src.n };
    for (const d of ["in", "out", "home"]) {
      const s = src[d];
      if (typeof s !== "string") continue;
      const a = rig[d] = new Array(s.length / 2);
      for (let i = 0; i < a.length; i++) a[i] = B64.indexOf(s[2 * i]) * 64 + B64.indexOf(s[2 * i + 1]) - 2048;
    }
    return (_rigs[id] = rig);
  }
  const RIG_V = new Float64Array(7);
  function rigSample(id, dir, u, side = 1, o = null) {
    const rig = rigData(id);
    if (!rig) return null;
    const s = rig[dir] || rig.in, n = rig.n, f = Math.max(0, Math.min(1, Number.isFinite(u) ? u : 0)) * (n - 1);
    const i = Math.min(n - 2, Math.floor(f)), k = f - i, m = side < 0 ? -1 : 1, v = RIG_V;
    const j0 = Math.max(0, i - 1) * 7, j1 = i * 7, j2 = (i + 1) * 7, j3 = Math.min(n - 1, i + 2) * 7;
    for (let c = 0; c < 7; c++) {
      const p0 = s[j0 + c], p1 = s[j1 + c], p2 = s[j2 + c], p3 = s[j3 + c];
      v[c] = p1 + 0.5 * k * (p2 - p0 + k * (2 * p0 - 5 * p1 + 4 * p2 - p3 + k * (3 * (p1 - p2) + p3 - p0)));
    }
    if (!o) o = { eye: [0, 0, 0], aim: [0, 0, 0], fov: 0 };
    const e = o.eye, a = o.aim;
    e[0] = m * Math.max(-5.2, Math.min(5.2, v[0] / 100)); e[1] = Math.max(0.3, Math.min(3.6, v[1] / 100)); e[2] = Math.max(-6.2, Math.min(6.05, v[2] / 100));
    a[0] = m * v[3] / 100; a[1] = v[4] / 100; a[2] = v[5] / 100; o.fov = v[6] / 10;
    return o;
  }
  // Map the tuned car timeline onto the clip's authored marks. A short
  // opening starts with the team already in position, avoiding a sprint.
  function crewTime(id, t, T, results) {
    const clip = CLIPS[id];
    if (!clip) return t;
    if (T.dir === "out") {
      const launch = 2.9 + clip.extra, elapsed = t - (T.door + T.hold + clip.extra);
      if (T.door === 1.8 && T.hold === 1.1 && T.run === 5) return t;
      if (elapsed < 0) return Math.max(0, launch + elapsed);
      // Pushers follow the car through the first 0.8 authored seconds.
      // Once the hands release, the crew recover at walking speed.
      const driven = id === "pushout" ? Math.min(elapsed, .8 * T.run / 5) : 0;
      return launch + driven * 5 / T.run + (elapsed - driven);
    }
    const result = results[clip.result];
    const park = clip.len - clip.extra - .3 - (result ? result.end : 0);
    const back = 3.6 * (result ? result.back : 1);
    if (Math.abs(park - T.park) < 1e-8 && T.door === 1.8 && T.back === back &&
        Math.abs(T.lane - 2.6 * (result ? result.lane : 1)) < 1e-8) return t;
    if (t >= T.park) return t + (park - T.park);
    if (t < T.door) return 1.8 * t / T.door;
    const start = T.park - T.back;
    if (t >= start) return park - back * (T.park - t) / T.back;
    // Recovery pushers are keyed to the moving car even during the lane leg.
    const lane = 2.6 * (result ? result.lane : 1);
    if (t < T.door + T.lane) {
      const u = (t - T.door) / T.lane;
      if (id === "recover" && !T.result?.pushed) {
        // Invert the push clip's smoothstep at the engine-driven car's position. With no
        // hold beat, the turn the clip makes there plays while the car rolls to its stop.
        const w = T.pause ? 0 : Math.max(0, (u - .6) / .4);
        return 1.8 + lane * (.5 - Math.sin(Math.asin(2 * (1 - u) ** 2 - 1) / 3)) + (park - back - 1.8 - lane) * w * w * (3 - 2 * w);
      }
      return 1.8 + (T.pause ? lane : park - back - 1.8) * u;
    }
    return park - back - (park - back - 1.8 - lane) * (start - t) / T.pause;
  }
  return Object.freeze({ RIGS, CLIPS, value, makeCrew, crewTime, rigData, rigSample });
})();
