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
  // Blender 4.2.0; tools/gen/blender/crew-choreo.py; SINE ease-in-out keys.
  // Source SHA256: 69ac239eaec5bc8b89acbdbebb471e3b83e99e0d1b2f7e13c4a6d13030582697
  const CLIPS = {"marshal":{"dir":"in","extra":1.6,"len":10.3,"label":"MARSHAL CREW","actors":[{"prop":"none","lin":0,"ch":{"x":[0.0,1.7,1.85,1.7,3.4,3.1,7.65,3.1,8.8,2.2,9.3,2.2],"z":[0.0,4.6,1.85,4.6,3.4,9.7,7.65,9.7,8.8,3.4,9.3,3.4],"yaw":[0.0,0.0,1.6,0.268,3.4,0.268,3.75,-1.1,3.8,-1.1,5.6,-0.74,6.8,-2.4,7.2,-2.4,7.4,-3.0,8.8,-3.0,9.15,-1.571,9.3,-1.571],"walk":[0.0,0.0,1.85,0.0,3.4,-5.289,7.65,-5.289,8.8,-11.653,9.3,-11.653],"crouch":[0.0,0.0,9.3,0.0],"lean":[0.0,0.0,3.75,0.0,3.8,0.04,6.8,0.04,7.2,0.0,9.3,0.0],"handY":[0.0,0.85,3.75,0.85,3.8,1.5,6.8,1.5,7.2,0.85,9.15,0.85,9.3,1.62],"reach":[0.0,0.03,3.75,0.03,3.8,0.45,6.8,0.45,7.2,0.03,9.15,0.03,9.3,0.25],"wave":[0.0,0.0,3.75,0.0,3.8,1.0,6.8,1.0,7.2,0.0,9.3,0.0],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-2.7,6.65,-2.7,7.9,-2.0,10.0,-2.0],"z":[0.0,-4.4,6.65,-4.4,7.9,3.6,10.0,3.6],"yaw":[0.0,0.6,6.2,0.6,6.4,0.087,7.9,0.087,8.25,1.571,10.0,1.571],"walk":[0.0,0.0,6.65,0.0,7.9,-8.031,10.0,-8.031],"crouch":[0.0,0.0,8.6,0.0,9.0,0.34,10.0,0.0],"lean":[0.0,0.0,8.6,0.0,9.0,0.26,10.0,0.0],"handY":[0.0,0.85,8.6,0.85,9.0,0.5,10.0,0.85],"reach":[0.0,0.03,8.6,0.03,9.0,0.46,10.0,0.03],"wave":[0.0,0.0,8.6,0.0,9.0,0.2,10.0,0.0],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,2.8,8.65,2.8,9.4,1.55,10.3,1.55],"z":[0.0,-4.6,8.65,-4.6,9.4,-2.6,10.3,-2.6],"yaw":[0.0,-0.5,8.3,-0.5,8.4,-0.559,9.4,-0.559,9.75,-1.571,10.3,-1.571],"walk":[0.0,0.0,8.65,0.0,9.4,-2.358,10.3,-2.358],"crouch":[0.0,0.0,9.75,0.0,9.8,0.4,10.3,0.4],"lean":[0.0,0.0,9.75,0.0,9.8,0.28,10.3,0.28],"handY":[0.0,0.85,9.75,0.85,9.8,0.46,10.3,0.46],"reach":[0.0,0.03,9.75,0.03,9.8,0.42,10.3,0.42],"wave":[0.0,0.0,9.75,0.0,9.8,0.3,10.3,0.3],"hold":[0.0,0.0]}}]},"inspect":{"dir":"in","extra":4.2,"len":12.9,"label":"INSPECTION CREW","actors":[{"prop":"none","lin":0,"ch":{"x":[0.0,-3.3,8.5,-3.3,9.7,-1.6,11.6,-1.6,12.5,-2.6],"z":[0.0,1.7,12.5,1.7],"yaw":[0.0,1.571,12.5,1.571],"walk":[0.0,0.0,8.5,0.0,9.7,-1.7,11.6,-1.7,12.5,-0.7],"crouch":[0.0,0.0,9.7,0.0,10.0,0.4,11.5,0.0],"lean":[0.0,0.0,9.7,0.0,10.0,0.28,11.5,0.0],"handY":[0.0,0.85,9.7,0.85,10.0,0.46,11.5,0.85],"reach":[0.0,0.03,9.7,0.03,10.0,0.42,11.5,0.03],"wave":[0.0,0.0,9.7,0.0,10.0,0.3,11.5,0.0],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,3.3,8.65,3.3,9.85,1.6,11.75,1.6,12.65,2.6],"z":[0.0,1.7,12.65,1.7],"yaw":[0.0,-1.571,12.65,-1.571],"walk":[0.0,0.0,8.65,0.0,9.85,-1.7,11.75,-1.7,12.65,-0.7],"crouch":[0.0,0.0,9.85,0.0,10.15,0.4,11.65,0.0],"lean":[0.0,0.0,9.85,0.0,10.15,0.28,11.65,0.0],"handY":[0.0,0.85,9.85,0.85,10.15,0.46,11.65,0.85],"reach":[0.0,0.03,9.85,0.03,10.15,0.42,11.65,0.03],"wave":[0.0,0.0,9.85,0.0,10.15,0.3,11.65,0.0],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-3.3,8.8,-3.3,10.0,-1.6,11.9,-1.6,12.8,-2.6],"z":[0.0,-1.6,12.8,-1.6],"yaw":[0.0,1.571,12.8,1.571],"walk":[0.0,0.0,8.8,0.0,10.0,-1.7,11.9,-1.7,12.8,-0.7],"crouch":[0.0,0.0,10.0,0.0,10.3,0.4,11.8,0.0],"lean":[0.0,0.0,10.0,0.0,10.3,0.28,11.8,0.0],"handY":[0.0,0.85,10.0,0.85,10.3,0.46,11.8,0.85],"reach":[0.0,0.03,10.0,0.03,10.3,0.42,11.8,0.03],"wave":[0.0,0.0,10.0,0.0,10.3,0.3,11.8,0.0],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,3.3,8.95,3.3,10.15,1.6,12.05,1.6,12.95,2.6],"z":[0.0,-1.6,12.95,-1.6],"yaw":[0.0,-1.571,12.95,-1.571],"walk":[0.0,0.0,8.95,0.0,10.15,-1.7,12.05,-1.7,12.95,-0.708],"crouch":[0.0,0.0,10.15,0.0,10.45,0.4,11.95,0.0],"lean":[0.0,0.0,10.15,0.0,10.45,0.28,11.95,0.0],"handY":[0.0,0.85,10.15,0.85,10.45,0.46,11.95,0.85],"reach":[0.0,0.03,10.15,0.03,10.45,0.42,11.95,0.03],"wave":[0.0,0.0,10.15,0.0,10.45,0.3,11.95,0.0],"hold":[0.0,0.0]}},{"prop":"tablet","lin":0,"ch":{"x":[0.0,-4.2,8.85,-4.2,10.2,-1.75,12.2,-1.75],"z":[0.0,-4.8,8.85,-4.8,10.2,-0.2,12.2,-0.2],"yaw":[0.0,0.5,8.5,0.5,8.6,0.489,10.2,0.489,10.55,1.571,12.2,1.571],"walk":[0.0,0.0,8.85,0.0,10.2,-5.212,12.2,-5.212],"crouch":[0.0,0.0,8.5,0.0],"lean":[0.0,0.0,8.5,0.06,10.55,0.06,10.8,0.22,12.2,0.06],"handY":[0.0,0.85,8.5,1.12],"reach":[0.0,0.03,8.5,0.32],"wave":[0.0,0.0,8.5,0.0],"hold":[0.0,0.0,8.5,1.0]}}]},"debrief":{"dir":"in","extra":3.4,"len":12.1,"label":"DEBRIEF CREW","actors":[{"prop":"tablet","lin":0,"ch":{"x":[0.0,-4.0,8.75,-4.0,9.9,-1.5,11.6,-1.5],"z":[0.0,-3.2,8.75,-3.2,9.9,0.25,11.6,0.25],"yaw":[0.0,0.9,8.4,0.9,8.5,0.627,9.9,0.627,10.25,1.571,11.6,1.571],"walk":[0.0,0.0,8.75,0.0,9.9,-4.261,11.6,-4.261],"crouch":[0.0,0.0,8.4,0.0],"lean":[0.0,0.0,8.4,0.06,10.25,0.06,10.4,0.32,11.6,0.06],"handY":[0.0,0.85,8.4,1.12,10.25,1.12,10.4,1.15,11.6,1.12],"reach":[0.0,0.03,8.4,0.32,10.25,0.32,10.4,0.38,11.6,0.32],"wave":[0.0,0.0,8.4,0.0],"hold":[0.0,0.0,8.4,1.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,3.6,8.75,3.6,9.6,1.45,11.7,1.45],"z":[0.0,1.0,8.75,1.0,9.6,0.35,11.7,0.35],"yaw":[0.0,-1.571,8.5,-1.864,9.6,-1.864,9.95,-1.571,11.7,-1.571],"walk":[0.0,0.0,8.75,0.0,9.6,-2.246,11.7,-2.246],"crouch":[0.0,0.0,9.95,0.0,10.0,0.05,11.3,0.05,11.7,0.0],"lean":[0.0,0.0,9.95,0.0,10.0,0.38,11.3,0.38,11.7,0.0],"handY":[0.0,0.85,9.95,0.85,10.0,1.0,11.3,1.0,11.7,1.28],"reach":[0.0,0.03,9.95,0.03,10.0,0.6,11.3,0.6,11.7,0.3],"wave":[0.0,0.0,11.3,0.0,11.7,1.0],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,2.2,8.85,2.2,9.6,0.0,11.6,0.0],"z":[0.0,4.6,8.85,4.6,9.6,3.6,11.6,3.6],"yaw":[0.0,-2.4,8.6,-1.997,9.6,-1.997,9.95,3.142,11.6,3.142],"walk":[0.0,0.0,8.85,0.0,9.6,-2.417,11.6,-2.417],"crouch":[0.0,0.0,9.95,0.0,10.0,0.34,11.2,0.34,11.6,0.0],"lean":[0.0,0.0,9.95,0.0,10.0,0.26,11.2,0.26,11.6,0.0],"handY":[0.0,0.85,9.95,0.85,10.0,0.5,11.2,0.5,11.6,0.85],"reach":[0.0,0.03,9.95,0.03,10.0,0.46,11.2,0.46,11.6,0.03],"wave":[0.0,0.0,9.95,0.0,10.0,0.2,11.2,0.2,11.6,0.0],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-3.6,11.3,-3.6],"z":[0.0,-2.0,11.3,-2.0],"yaw":[0.0,1.571,11.3,1.571],"walk":[0.0,0.0,11.3,0.0],"crouch":[0.0,0.0,11.3,0.0],"lean":[0.0,0.0,11.3,0.0],"handY":[0.0,0.85,10.9,0.85,11.3,1.28],"reach":[0.0,0.03,10.9,0.03,11.3,0.3],"wave":[0.0,0.0,10.9,0.0,11.3,1.0],"hold":[0.0,0.0]}}]},"sendoff":{"dir":"out","extra":0.6,"len":11.159,"label":"SEND-OFF CREW","actors":[{"prop":"none","lin":0,"ch":{"x":[0.0,2.05,7.1,2.05],"z":[0.0,5.3,7.1,5.3],"yaw":[0.0,-1.221,7.1,-1.221],"walk":[0.0,0.0,7.1,0.0],"crouch":[0.0,0.0,7.1,0.0],"lean":[0.0,0.0,7.1,0.0],"handY":[0.0,0.85,2.205,0.85,2.805,1.88,6.6,1.88,7.1,1.28],"reach":[0.0,0.03,2.205,0.03,2.805,0.12,6.6,0.12,7.1,0.3],"wave":[0.0,0.0,2.205,0.0,2.805,0.6,6.6,0.6,7.1,1.0],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,2.75,7.1,2.75],"z":[0.0,4.5,7.1,4.5],"yaw":[0.0,-1.221,7.1,-1.221],"walk":[0.0,0.0,7.1,0.0],"crouch":[0.0,0.0,7.1,0.0],"lean":[0.0,0.0,7.1,0.0],"handY":[0.0,0.85,2.275,0.85,2.875,1.88,6.6,1.88,7.1,1.28],"reach":[0.0,0.03,2.275,0.03,2.875,0.12,6.6,0.12,7.1,0.3],"wave":[0.0,0.0,2.275,0.0,2.875,0.6,6.6,0.6,7.1,1.0],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,3.5,7.1,3.5],"z":[0.0,3.6,7.1,3.6],"yaw":[0.0,-1.221,7.1,-1.221],"walk":[0.0,0.0,7.1,0.0],"crouch":[0.0,0.0,7.1,0.0],"lean":[0.0,0.0,7.1,0.0],"handY":[0.0,0.85,2.35,0.85,2.95,1.88,6.6,1.88,7.1,1.28],"reach":[0.0,0.03,2.35,0.03,2.95,0.12,6.6,0.12,7.1,0.3],"wave":[0.0,0.0,2.35,0.0,2.95,0.6,6.6,0.6,7.1,1.0],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-2.05,7.1,-2.05],"z":[0.0,5.3,7.1,5.3],"yaw":[0.0,1.221,7.1,1.221],"walk":[0.0,0.0,7.1,0.0],"crouch":[0.0,0.0,7.1,0.0],"lean":[0.0,0.0,7.1,0.0],"handY":[0.0,0.85,2.205,0.85,2.805,1.88,6.6,1.88,7.1,1.28],"reach":[0.0,0.03,2.205,0.03,2.805,0.12,6.6,0.12,7.1,0.3],"wave":[0.0,0.0,2.205,0.0,2.805,0.6,6.6,0.6,7.1,1.0],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-2.75,7.1,-2.75],"z":[0.0,4.5,7.1,4.5],"yaw":[0.0,1.221,7.1,1.221],"walk":[0.0,0.0,7.1,0.0],"crouch":[0.0,0.0,7.1,0.0],"lean":[0.0,0.0,7.1,0.0],"handY":[0.0,0.85,2.275,0.85,2.875,1.88,6.6,1.88,7.1,1.28],"reach":[0.0,0.03,2.275,0.03,2.875,0.12,6.6,0.12,7.1,0.3],"wave":[0.0,0.0,2.275,0.0,2.875,0.6,6.6,0.6,7.1,1.0],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-3.5,7.1,-3.5],"z":[0.0,3.6,7.1,3.6],"yaw":[0.0,1.221,7.1,1.221],"walk":[0.0,0.0,7.1,0.0],"crouch":[0.0,0.0,7.1,0.0],"lean":[0.0,0.0,7.1,0.0],"handY":[0.0,0.85,2.35,0.85,2.95,1.88,6.6,1.88,7.1,1.28],"reach":[0.0,0.03,2.35,0.03,2.95,0.12,6.6,0.12,7.1,0.3],"wave":[0.0,0.0,2.35,0.0,2.95,0.6,6.6,0.6,7.1,1.0],"hold":[0.0,0.0]}}]},"pushout":{"dir":"out","extra":0,"len":10.559,"label":"PUSH-OUT CREW","actors":[{"prop":"none","lin":1,"ch":{"x":[0.0,0.5,6.8,0.5],"z":[0.0,-4.6,0.3,-4.6,0.333,-4.598,0.417,-4.575,0.5,-4.528,0.583,-4.459,0.667,-4.37,0.75,-4.265,0.833,-4.149,0.917,-4.025,1.0,-3.9,1.083,-3.777,1.167,-3.662,1.25,-3.561,1.333,-3.475,1.417,-3.41,1.5,-3.368,1.583,-3.351,1.6,-3.35,2.917,-3.35,3.0,-3.335,3.083,-3.3,3.167,-3.243,3.25,-3.166,3.333,-3.068,3.417,-2.949,3.5,-2.81,3.583,-2.649,3.667,-2.468,3.7,-2.389,6.8,-2.389],"yaw":[0.0,0.0,6.8,0.0],"walk":[0.0,0.0,0.3,0.0,0.333,-0.002,0.417,-0.025,0.5,-0.072,0.583,-0.141,0.667,-0.23,0.75,-0.335,0.833,-0.451,0.917,-0.575,1.0,-0.7,1.083,-0.823,1.167,-0.938,1.25,-1.039,1.333,-1.125,1.417,-1.19,1.5,-1.232,1.583,-1.249,1.6,-1.25,2.917,-1.25,3.0,-1.265,3.083,-1.3,3.167,-1.357,3.25,-1.434,3.333,-1.532,3.417,-1.651,3.5,-1.79,3.583,-1.951,3.667,-2.132,3.7,-2.211,6.8,-2.211],"crouch":[0.0,0.0,0.3,0.0,1.6,0.1,3.7,0.1,4.2,0.0,6.8,0.0],"lean":[0.0,0.0,0.3,0.0,1.6,0.22,3.7,0.22,4.2,0.0,6.8,0.0],"handY":[0.0,0.85,0.3,0.85,1.6,0.92,3.7,0.92,4.2,0.85,4.7,1.62,6.4,1.62,6.8,0.85],"reach":[0.0,0.03,0.3,0.03,1.6,0.5,3.7,0.5,4.2,0.03,4.7,0.25,6.4,0.25,6.8,0.03],"wave":[0.0,0.0,4.2,0.0,4.7,0.7,6.4,0.7,6.8,0.0],"hold":[0.0,0.0]}},{"prop":"none","lin":1,"ch":{"x":[0.0,-0.5,6.8,-0.5],"z":[0.0,-4.6,0.3,-4.6,0.333,-4.598,0.417,-4.575,0.5,-4.528,0.583,-4.459,0.667,-4.37,0.75,-4.265,0.833,-4.149,0.917,-4.025,1.0,-3.9,1.083,-3.777,1.167,-3.662,1.25,-3.561,1.333,-3.475,1.417,-3.41,1.5,-3.368,1.583,-3.351,1.6,-3.35,2.917,-3.35,3.0,-3.335,3.083,-3.3,3.167,-3.243,3.25,-3.166,3.333,-3.068,3.417,-2.949,3.5,-2.81,3.583,-2.649,3.667,-2.468,3.7,-2.389,6.8,-2.389],"yaw":[0.0,0.0,6.8,0.0],"walk":[0.0,0.0,0.3,0.0,0.333,-0.002,0.417,-0.025,0.5,-0.072,0.583,-0.141,0.667,-0.23,0.75,-0.335,0.833,-0.451,0.917,-0.575,1.0,-0.7,1.083,-0.823,1.167,-0.938,1.25,-1.039,1.333,-1.125,1.417,-1.19,1.5,-1.232,1.583,-1.249,1.6,-1.25,2.917,-1.25,3.0,-1.265,3.083,-1.3,3.167,-1.357,3.25,-1.434,3.333,-1.532,3.417,-1.651,3.5,-1.79,3.583,-1.951,3.667,-2.132,3.7,-2.211,6.8,-2.211],"crouch":[0.0,0.0,0.3,0.0,1.6,0.1,3.7,0.1,4.2,0.0,6.8,0.0],"lean":[0.0,0.0,0.3,0.0,1.6,0.22,3.7,0.22,4.2,0.0,6.8,0.0],"handY":[0.0,0.85,0.3,0.85,1.6,0.92,3.7,0.92,4.2,0.85,4.7,1.62,6.4,1.62,6.8,0.85],"reach":[0.0,0.03,0.3,0.03,1.6,0.5,3.7,0.5,4.2,0.03,4.7,0.25,6.4,0.25,6.8,0.03],"wave":[0.0,0.0,4.2,0.0,4.7,0.7,6.4,0.7,6.8,0.0],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,2.2,7.0,2.2],"z":[0.0,3.0,7.0,3.0],"yaw":[0.0,-1.271,7.0,-1.271],"walk":[0.0,0.0,7.0,0.0],"crouch":[0.0,0.0,7.0,0.0],"lean":[0.0,0.0,1.8,0.0,2.2,0.05,4.0,0.0,7.0,0.0],"handY":[0.0,0.85,1.8,0.85,2.2,1.45,4.0,1.88,6.5,1.88,7.0,1.28],"reach":[0.0,0.03,1.8,0.03,2.2,0.6,4.0,0.12,6.5,0.12,7.0,0.3],"wave":[0.0,0.0,1.8,0.0,2.2,0.2,4.0,0.6,6.5,0.6,7.0,1.0],"hold":[0.0,0.0]}}]},"check":{"dir":"out","extra":3.0,"len":13.559,"label":"FINAL CHECK CREW","actors":[{"prop":"none","lin":0,"ch":{"x":[0.0,-1.6,3.0,-1.6,4.2,-3.4,6.8,-3.4],"z":[0.0,1.7,3.0,1.7,4.2,1.9,6.8,1.9],"yaw":[0.0,1.571,6.8,1.571],"walk":[0.0,0.0,3.0,0.0,4.2,1.8,6.8,1.8],"crouch":[0.0,0.4,2.6,0.4,2.9,0.0,6.8,0.0],"lean":[0.0,0.28,2.6,0.28,2.9,0.0,6.8,0.0],"handY":[0.0,0.46,2.6,0.46,2.9,0.85,4.2,0.85,4.6,1.62,6.8,1.62],"reach":[0.0,0.42,2.6,0.42,2.9,0.03,4.2,0.03,4.6,0.25,6.8,0.25],"wave":[0.0,0.3,2.6,0.3,2.9,0.0,6.8,0.0],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,1.6,3.3,1.6,4.5,3.4,6.8,3.4],"z":[0.0,-1.6,3.3,-1.6,4.5,-1.8,6.8,-1.8],"yaw":[0.0,-1.571,6.8,-1.571],"walk":[0.0,0.0,3.3,0.0,4.5,1.8,6.8,1.8],"crouch":[0.0,0.4,2.9,0.4,3.2,0.0,6.8,0.0],"lean":[0.0,0.28,2.9,0.28,3.2,0.0,6.8,0.0],"handY":[0.0,0.46,2.9,0.46,3.2,0.85,4.5,0.85,4.9,1.62,6.8,1.62],"reach":[0.0,0.42,2.9,0.42,3.2,0.03,4.5,0.03,4.9,0.25,6.8,0.25],"wave":[0.0,0.3,2.9,0.3,3.2,0.0,6.8,0.0],"hold":[0.0,0.0]}},{"prop":"tablet","lin":0,"ch":{"x":[0.0,-1.55,3.2,-1.55,4.4,-3.0,4.8,-3.0],"z":[0.0,0.25,4.8,0.25],"yaw":[0.0,1.571,4.8,1.571],"walk":[0.0,0.0,3.2,0.0,4.4,1.45,4.8,1.45],"crouch":[0.0,0.0],"lean":[0.0,0.3,2.8,0.3,3.1,0.06],"handY":[0.0,1.12,4.4,1.12,4.8,1.4],"reach":[0.0,0.32],"wave":[0.0,0.0],"hold":[0.0,1.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,0.0,3.05,0.0,4.0,2.0,5.8,2.0],"z":[0.0,3.6,3.05,3.6,4.0,4.4,5.8,4.4],"yaw":[0.0,-3.142,2.7,-3.142,2.8,1.19,4.0,1.19,4.35,-1.571,5.8,-1.571],"walk":[0.0,0.0,3.05,0.0,4.0,-2.154,5.8,-2.154],"crouch":[0.0,0.34,2.4,0.34,2.7,0.0,5.8,0.0],"lean":[0.0,0.26,2.4,0.26,2.7,0.0,4.35,0.0,4.6,0.04,5.8,0.0],"handY":[0.0,0.5,2.4,0.5,2.7,0.85,4.35,0.85,4.6,1.5,5.8,1.88],"reach":[0.0,0.46,2.4,0.46,2.7,0.03,4.35,0.03,4.6,0.45,5.8,0.12],"wave":[0.0,0.2,2.4,0.2,2.7,0.0,4.35,0.0,4.6,1.0,5.8,0.6],"hold":[0.0,0.0]}}]},"pit":{"dir":"pit","extra":0,"len":2.2,"label":"PIT STOP CREW","actors":[{"prop":"jack","lin":0,"ch":{"x":[0.0,0.0,2.112,0.0,2.2,1.15],"z":[0.0,4.25,2.112,4.25,2.2,4.15],"yaw":[0.0,-3.142,2.2,-3.142],"walk":[0.0,0.0,2.09,0.0,2.112,-0.001,2.2,-0.1],"crouch":[0.0,0.12,0.242,0.24,1.914,0.24,2.09,0.12],"lean":[0.0,0.2,0.242,0.32,1.914,0.32,2.09,0.2],"handY":[0.0,0.92,0.242,0.64,1.914,0.64,2.09,0.92],"reach":[0.0,0.5,0.242,0.6,1.914,0.6,2.09,0.5],"wave":[0.0,0.0],"hold":[0.0,1.0,2.09,1.0]}},{"prop":"jack","lin":0,"ch":{"x":[0.0,0.0,2.134,0.0],"z":[0.0,-3.95,2.134,-3.95],"yaw":[0.0,0.0,2.134,0.0],"walk":[0.0,0.0,2.134,0.0],"crouch":[0.0,0.12,0.242,0.24,1.914,0.24,2.134,0.12],"lean":[0.0,0.2,0.242,0.32,1.914,0.32,2.134,0.2],"handY":[0.0,0.92,0.242,0.64,1.914,0.64,2.134,0.92],"reach":[0.0,0.5,0.242,0.6,1.914,0.6,2.134,0.5],"wave":[0.0,0.0],"hold":[0.0,1.0,2.134,1.0]}},{"prop":"gun","lin":0,"ch":{"x":[0.0,1.72,2.024,1.72],"z":[0.0,1.7,2.024,1.7],"yaw":[0.0,-1.571,2.024,-1.571],"walk":[0.0,0.0,2.024,0.0],"crouch":[0.0,0.45,0.308,0.45,0.374,0.4,1.452,0.4,1.54,0.45,1.848,0.45,2.024,0.0],"lean":[0.0,0.26,0.308,0.26,0.374,0.04,1.452,0.04,1.54,0.26,1.848,0.26,2.024,0.0],"handY":[0.0,0.42,0.308,0.42,0.374,0.5,1.452,0.5,1.54,0.42,1.848,0.42,2.024,1.62],"reach":[0.0,0.5,0.308,0.5,0.374,0.22,1.452,0.22,1.54,0.5,1.848,0.5,2.024,0.25],"wave":[0.0,0.25,0.308,0.25,0.374,0.0,1.54,0.0,1.716,0.25,1.848,0.0,2.024,0.0],"hold":[0.0,1.0,2.024,1.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,1.25,0.33,1.25,0.594,1.8,1.496,1.8,1.76,1.25,1.848,1.25,2.2,1.45],"z":[0.0,2.65,1.848,2.65,2.2,3.15],"yaw":[0.0,-2.646,2.2,-2.646],"walk":[0.0,0.0,0.33,0.0,0.594,0.262,1.496,0.262,1.76,-0.0,1.848,0.0,2.2,0.535],"crouch":[0.0,0.36,1.76,0.36,1.848,0.0],"lean":[0.0,0.26,1.76,0.26,1.848,0.0],"handY":[0.0,0.5,0.594,0.5,1.012,0.48,1.1,0.6,1.188,0.48,1.76,0.48,1.848,0.85],"reach":[0.0,0.55,1.76,0.55,1.848,0.03],"wave":[0.0,0.0,1.848,0.0],"hold":[0.0,0.0]}},{"prop":"gun","lin":0,"ch":{"x":[0.0,-1.72,2.024,-1.72],"z":[0.0,1.7,2.024,1.7],"yaw":[0.0,1.571,2.024,1.571],"walk":[0.0,0.0,2.024,0.0],"crouch":[0.0,0.45,0.308,0.45,0.374,0.4,1.452,0.4,1.54,0.45,1.848,0.45,2.024,0.0],"lean":[0.0,0.26,0.308,0.26,0.374,0.04,1.452,0.04,1.54,0.26,1.848,0.26,2.024,0.0],"handY":[0.0,0.42,0.308,0.42,0.374,0.5,1.452,0.5,1.54,0.42,1.848,0.42,2.024,1.62],"reach":[0.0,0.5,0.308,0.5,0.374,0.22,1.452,0.22,1.54,0.5,1.848,0.5,2.024,0.25],"wave":[0.0,0.25,0.308,0.25,0.374,0.0,1.54,0.0,1.716,0.25,1.848,0.0,2.024,0.0],"hold":[0.0,1.0,2.024,1.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-1.25,0.33,-1.25,0.594,-1.8,1.496,-1.8,1.76,-1.25,1.848,-1.25,2.2,-1.45],"z":[0.0,2.65,1.848,2.65,2.2,3.15],"yaw":[0.0,2.646,2.2,2.646],"walk":[0.0,0.0,0.33,0.0,0.594,0.262,1.496,0.262,1.76,-0.0,1.848,0.0,2.2,0.535],"crouch":[0.0,0.36,1.76,0.36,1.848,0.0],"lean":[0.0,0.26,1.76,0.26,1.848,0.0],"handY":[0.0,0.5,0.594,0.5,1.012,0.48,1.1,0.6,1.188,0.48,1.76,0.48,1.848,0.85],"reach":[0.0,0.55,1.76,0.55,1.848,0.03],"wave":[0.0,0.0,1.848,0.0],"hold":[0.0,0.0]}},{"prop":"gun","lin":0,"ch":{"x":[0.0,1.72,2.024,1.72],"z":[0.0,-1.6,2.024,-1.6],"yaw":[0.0,-1.571,2.024,-1.571],"walk":[0.0,0.0,2.024,0.0],"crouch":[0.0,0.45,0.308,0.45,0.374,0.4,1.452,0.4,1.54,0.45,1.848,0.45,2.024,0.0],"lean":[0.0,0.26,0.308,0.26,0.374,0.04,1.452,0.04,1.54,0.26,1.848,0.26,2.024,0.0],"handY":[0.0,0.42,0.308,0.42,0.374,0.5,1.452,0.5,1.54,0.42,1.848,0.42,2.024,1.62],"reach":[0.0,0.5,0.308,0.5,0.374,0.22,1.452,0.22,1.54,0.5,1.848,0.5,2.024,0.25],"wave":[0.0,0.25,0.308,0.25,0.374,0.0,1.54,0.0,1.716,0.25,1.848,0.0,2.024,0.0],"hold":[0.0,1.0,2.024,1.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,1.25,0.33,1.25,0.594,1.8,1.496,1.8,1.76,1.25,1.848,1.25,2.2,1.45],"z":[0.0,-2.55,1.848,-2.55,2.2,-3.05],"yaw":[0.0,-0.523,2.2,-0.523],"walk":[0.0,0.0,0.33,0.0,0.594,0.275,1.496,0.275,1.76,-0.0,1.848,0.0,2.2,0.533],"crouch":[0.0,0.36,1.76,0.36,1.848,0.0],"lean":[0.0,0.26,1.76,0.26,1.848,0.0],"handY":[0.0,0.5,0.594,0.5,1.012,0.48,1.1,0.6,1.188,0.48,1.76,0.48,1.848,0.85],"reach":[0.0,0.55,1.76,0.55,1.848,0.03],"wave":[0.0,0.0,1.848,0.0],"hold":[0.0,0.0]}},{"prop":"gun","lin":0,"ch":{"x":[0.0,-1.72,2.024,-1.72],"z":[0.0,-1.6,2.024,-1.6],"yaw":[0.0,1.571,2.024,1.571],"walk":[0.0,0.0,2.024,0.0],"crouch":[0.0,0.45,0.308,0.45,0.374,0.4,1.452,0.4,1.54,0.45,1.848,0.45,2.024,0.0],"lean":[0.0,0.26,0.308,0.26,0.374,0.04,1.452,0.04,1.54,0.26,1.848,0.26,2.024,0.0],"handY":[0.0,0.42,0.308,0.42,0.374,0.5,1.452,0.5,1.54,0.42,1.848,0.42,2.024,1.62],"reach":[0.0,0.5,0.308,0.5,0.374,0.22,1.452,0.22,1.54,0.5,1.848,0.5,2.024,0.25],"wave":[0.0,0.25,0.308,0.25,0.374,0.0,1.54,0.0,1.716,0.25,1.848,0.0,2.024,0.0],"hold":[0.0,1.0,2.024,1.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-1.25,0.33,-1.25,0.594,-1.8,1.496,-1.8,1.76,-1.25,1.848,-1.25,2.2,-1.45],"z":[0.0,-2.55,1.848,-2.55,2.2,-3.05],"yaw":[0.0,0.523,2.2,0.523],"walk":[0.0,0.0,0.33,0.0,0.594,0.275,1.496,0.275,1.76,-0.0,1.848,0.0,2.2,0.533],"crouch":[0.0,0.36,1.76,0.36,1.848,0.0],"lean":[0.0,0.26,1.76,0.26,1.848,0.0],"handY":[0.0,0.5,0.594,0.5,1.012,0.48,1.1,0.6,1.188,0.48,1.76,0.48,1.848,0.85],"reach":[0.0,0.55,1.76,0.55,1.848,0.03],"wave":[0.0,0.0,1.848,0.0],"hold":[0.0,0.0]}}]},"celebrate":{"dir":"in","extra":2.6,"len":15.11,"label":"CELEBRATION CREW","actors":[{"prop":"none","lin":0,"ch":{"x":[0.0,2.0,11.16,2.0,12.21,0.75,15.0,0.75],"z":[0.0,5.2,11.16,5.2,12.21,3.75,15.0,3.75],"yaw":[0.0,-1.221,10.71,-1.221,10.91,-2.43,12.21,-2.43,12.56,-2.944,15.0,-2.944],"walk":[0.0,0.0,11.16,-0.0,12.21,-1.914,15.0,-1.914],"crouch":[0.0,0.0,2.9,0.0,5.41,0.28,5.63,0.0,5.85,0.28,6.07,0.0,6.29,0.28,6.51,0.0,6.73,0.28,6.95,0.0,15.0,0.0],"lean":[0.0,0.0,2.9,0.0,5.41,0.12,5.63,0.0,5.85,0.12,6.07,0.0,6.29,0.12,6.51,0.0,6.73,0.12,6.95,0.0,15.0,0.0],"handY":[0.0,0.85,2.4,0.85,2.9,1.88,5.41,0.95,5.63,1.85,5.85,0.95,6.07,1.85,6.29,0.95,6.51,1.85,6.73,0.95,6.95,1.85,7.6,1.88,12.56,1.88,12.71,1.28,13.7,1.28,14.1,1.88,15.0,1.88],"reach":[0.0,0.03,2.4,0.03,2.9,0.12,5.41,0.3,5.63,0.14,5.85,0.3,6.07,0.14,6.29,0.3,6.51,0.14,6.73,0.3,6.95,0.14,7.6,0.12,12.56,0.12,12.71,0.3,13.7,0.3,14.1,0.12,15.0,0.12],"wave":[0.0,0.0,2.4,0.0,2.9,0.6,5.41,0.0,5.63,0.8,5.85,0.0,6.07,0.8,6.29,0.0,6.51,0.8,6.73,0.0,6.95,0.8,7.6,0.6,12.56,0.6,12.71,1.0,13.7,1.0,14.1,0.6,15.0,0.6],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,2.7,11.31,2.7,12.36,1.7,15.0,1.7],"z":[0.0,4.5,11.31,4.5,12.36,2.3,15.0,2.3],"yaw":[0.0,-1.221,10.86,-1.221,11.06,-2.715,12.36,-2.715,12.71,-2.505,15.0,-2.505],"walk":[0.0,0.0,11.31,-0.0,12.36,-2.417,15.0,-2.417],"crouch":[0.0,0.0,3.02,0.0,5.5,0.28,5.72,0.0,5.94,0.28,6.16,0.0,6.38,0.28,6.6,0.0,6.82,0.28,7.04,0.0,15.0,0.0],"lean":[0.0,0.0,3.02,0.0,5.5,0.12,5.72,0.0,5.94,0.12,6.16,0.0,6.38,0.12,6.6,0.0,6.82,0.12,7.04,0.0,15.0,0.0],"handY":[0.0,0.85,2.52,0.85,3.02,1.88,5.5,0.95,5.72,1.85,5.94,0.95,6.16,1.85,6.38,0.95,6.6,1.85,6.82,0.95,7.04,1.85,7.6,1.88,12.71,1.88,12.86,1.28,13.7,1.28,14.1,1.88,15.0,1.88],"reach":[0.0,0.03,2.52,0.03,3.02,0.12,5.5,0.3,5.72,0.14,5.94,0.3,6.16,0.14,6.38,0.3,6.6,0.14,6.82,0.3,7.04,0.14,7.6,0.12,12.71,0.12,12.86,0.3,13.7,0.3,14.1,0.12,15.0,0.12],"wave":[0.0,0.0,2.52,0.0,3.02,0.6,5.5,0.0,5.72,0.8,5.94,0.0,6.16,0.8,6.38,0.0,6.6,0.8,6.82,0.0,7.04,0.8,7.6,0.6,12.71,0.6,12.86,1.0,13.7,1.0,14.1,0.6,15.0,0.6],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,3.4,11.46,3.4,12.51,1.75,15.0,1.75],"z":[0.0,3.7,11.46,3.7,12.51,0.7,15.0,0.7],"yaw":[0.0,-1.221,11.01,-1.221,11.21,-2.639,12.51,-2.639,12.86,-1.951,15.0,-1.951],"walk":[0.0,0.0,11.46,-0.0,12.51,-3.424,15.0,-3.424],"crouch":[0.0,0.0,3.14,0.0,5.59,0.28,5.81,0.0,6.03,0.28,6.25,0.0,6.47,0.28,6.69,0.0,6.91,0.28,7.13,0.0,15.0,0.0],"lean":[0.0,0.0,3.14,0.0,5.59,0.12,5.81,0.0,6.03,0.12,6.25,0.0,6.47,0.12,6.69,0.0,6.91,0.12,7.13,0.0,15.0,0.0],"handY":[0.0,0.85,2.64,0.85,3.14,1.88,5.59,0.95,5.81,1.85,6.03,0.95,6.25,1.85,6.47,0.95,6.69,1.85,6.91,0.95,7.13,1.85,7.6,1.88,12.86,1.88,13.01,1.28,13.7,1.28,14.1,1.88,15.0,1.88],"reach":[0.0,0.03,2.64,0.03,3.14,0.12,5.59,0.3,5.81,0.14,6.03,0.3,6.25,0.14,6.47,0.3,6.69,0.14,6.91,0.3,7.13,0.14,7.6,0.12,12.86,0.12,13.01,0.3,13.7,0.3,14.1,0.12,15.0,0.12],"wave":[0.0,0.0,2.64,0.0,3.14,0.6,5.59,0.0,5.81,0.8,6.03,0.0,6.25,0.8,6.47,0.0,6.69,0.8,6.91,0.0,7.13,0.8,7.6,0.6,12.86,0.6,13.01,1.0,13.7,1.0,14.1,0.6,15.0,0.6],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,4.1,11.61,4.1,12.66,1.8,15.0,1.8],"z":[0.0,2.9,11.61,2.9,12.66,-0.9,15.0,-0.9],"yaw":[0.0,-1.221,11.16,-1.221,11.36,-2.597,12.66,-2.597,13.01,-1.107,15.0,-1.107],"walk":[0.0,0.0,11.61,-0.0,12.66,-4.442,15.0,-4.442],"crouch":[0.0,0.0,3.26,0.0,5.68,0.28,5.9,0.0,6.12,0.28,6.34,0.0,6.56,0.28,6.78,0.0,7.0,0.28,7.22,0.0,15.0,0.0],"lean":[0.0,0.0,3.26,0.0,5.68,0.12,5.9,0.0,6.12,0.12,6.34,0.0,6.56,0.12,6.78,0.0,7.0,0.12,7.22,0.0,15.0,0.0],"handY":[0.0,0.85,2.76,0.85,3.26,1.88,5.68,0.95,5.9,1.85,6.12,0.95,6.34,1.85,6.56,0.95,6.78,1.85,7.0,0.95,7.22,1.85,7.6,1.88,13.01,1.88,13.16,1.28,13.7,1.28,14.1,1.88,15.0,1.88],"reach":[0.0,0.03,2.76,0.03,3.26,0.12,5.68,0.3,5.9,0.14,6.12,0.3,6.34,0.14,6.56,0.3,6.78,0.14,7.0,0.3,7.22,0.14,7.6,0.12,13.01,0.12,13.16,0.3,13.7,0.3,14.1,0.12,15.0,0.12],"wave":[0.0,0.0,2.76,0.0,3.26,0.6,5.68,0.0,5.9,0.8,6.12,0.0,6.34,0.8,6.56,0.0,6.78,0.8,7.0,0.0,7.22,0.8,7.6,0.6,13.01,0.6,13.16,1.0,13.7,1.0,14.1,0.6,15.0,0.6],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-2.0,11.26,-2.0,12.31,-0.75,15.0,-0.75],"z":[0.0,5.2,11.26,5.2,12.31,3.75,15.0,3.75],"yaw":[0.0,1.221,10.81,1.221,11.01,2.43,12.31,2.43,12.66,2.944,15.0,2.944],"walk":[0.0,0.0,11.26,-0.0,12.31,-1.914,15.0,-1.914],"crouch":[0.0,0.0,3.1,0.0,5.63,0.28,5.85,0.0,6.07,0.28,6.29,0.0,6.51,0.28,6.73,0.0,6.95,0.28,7.17,0.0,15.0,0.0],"lean":[0.0,0.0,3.1,0.0,5.63,0.12,5.85,0.0,6.07,0.12,6.29,0.0,6.51,0.12,6.73,0.0,6.95,0.12,7.17,0.0,15.0,0.0],"handY":[0.0,0.85,2.6,0.85,3.1,1.88,5.63,0.95,5.85,1.85,6.07,0.95,6.29,1.85,6.51,0.95,6.73,1.85,6.95,0.95,7.17,1.85,7.6,1.88,12.66,1.88,12.81,1.28,13.7,1.28,14.1,1.88,15.0,1.88],"reach":[0.0,0.03,2.6,0.03,3.1,0.12,5.63,0.3,5.85,0.14,6.07,0.3,6.29,0.14,6.51,0.3,6.73,0.14,6.95,0.3,7.17,0.14,7.6,0.12,12.66,0.12,12.81,0.3,13.7,0.3,14.1,0.12,15.0,0.12],"wave":[0.0,0.0,2.6,0.0,3.1,0.6,5.63,0.0,5.85,0.8,6.07,0.0,6.29,0.8,6.51,0.0,6.73,0.8,6.95,0.0,7.17,0.8,7.6,0.6,12.66,0.6,12.81,1.0,13.7,1.0,14.1,0.6,15.0,0.6],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-2.7,11.41,-2.7,12.46,-1.7,15.0,-1.7],"z":[0.0,4.5,11.41,4.5,12.46,2.3,15.0,2.3],"yaw":[0.0,1.221,10.96,1.221,11.16,2.715,12.46,2.715,12.81,2.505,15.0,2.505],"walk":[0.0,0.0,11.41,-0.0,12.46,-2.417,15.0,-2.417],"crouch":[0.0,0.0,3.22,0.0,5.72,0.28,5.94,0.0,6.16,0.28,6.38,0.0,6.6,0.28,6.82,0.0,7.04,0.28,7.26,0.0,15.0,0.0],"lean":[0.0,0.0,3.22,0.0,5.72,0.12,5.94,0.0,6.16,0.12,6.38,0.0,6.6,0.12,6.82,0.0,7.04,0.12,7.26,0.0,15.0,0.0],"handY":[0.0,0.85,2.72,0.85,3.22,1.88,5.72,0.95,5.94,1.85,6.16,0.95,6.38,1.85,6.6,0.95,6.82,1.85,7.04,0.95,7.26,1.85,7.6,1.88,12.81,1.88,12.96,1.28,13.7,1.28,14.1,1.88,15.0,1.88],"reach":[0.0,0.03,2.72,0.03,3.22,0.12,5.72,0.3,5.94,0.14,6.16,0.3,6.38,0.14,6.6,0.3,6.82,0.14,7.04,0.3,7.26,0.14,7.6,0.12,12.81,0.12,12.96,0.3,13.7,0.3,14.1,0.12,15.0,0.12],"wave":[0.0,0.0,2.72,0.0,3.22,0.6,5.72,0.0,5.94,0.8,6.16,0.0,6.38,0.8,6.6,0.0,6.82,0.8,7.04,0.0,7.26,0.8,7.6,0.6,12.81,0.6,12.96,1.0,13.7,1.0,14.1,0.6,15.0,0.6],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-3.4,11.56,-3.4,12.61,-1.75,15.0,-1.75],"z":[0.0,3.7,11.56,3.7,12.61,0.7,15.0,0.7],"yaw":[0.0,1.221,11.11,1.221,11.31,2.639,12.61,2.639,12.96,1.951,15.0,1.951],"walk":[0.0,0.0,11.56,-0.0,12.61,-3.424,15.0,-3.424],"crouch":[0.0,0.0,3.34,0.0,5.81,0.28,6.03,0.0,6.25,0.28,6.47,0.0,6.69,0.28,6.91,0.0,7.13,0.28,7.35,0.0,15.0,0.0],"lean":[0.0,0.0,3.34,0.0,5.81,0.12,6.03,0.0,6.25,0.12,6.47,0.0,6.69,0.12,6.91,0.0,7.13,0.12,7.35,0.0,15.0,0.0],"handY":[0.0,0.85,2.84,0.85,3.34,1.88,5.81,0.95,6.03,1.85,6.25,0.95,6.47,1.85,6.69,0.95,6.91,1.85,7.13,0.95,7.35,1.85,7.6,1.88,12.96,1.88,13.11,1.28,13.7,1.28,14.1,1.88,15.0,1.88],"reach":[0.0,0.03,2.84,0.03,3.34,0.12,5.81,0.3,6.03,0.14,6.25,0.3,6.47,0.14,6.69,0.3,6.91,0.14,7.13,0.3,7.35,0.14,7.6,0.12,12.96,0.12,13.11,0.3,13.7,0.3,14.1,0.12,15.0,0.12],"wave":[0.0,0.0,2.84,0.0,3.34,0.6,5.81,0.0,6.03,0.8,6.25,0.0,6.47,0.8,6.69,0.0,6.91,0.8,7.13,0.0,7.35,0.8,7.6,0.6,12.96,0.6,13.11,1.0,13.7,1.0,14.1,0.6,15.0,0.6],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-4.1,11.71,-4.1,12.76,-1.8,15.0,-1.8],"z":[0.0,2.9,11.71,2.9,12.76,-0.9,15.0,-0.9],"yaw":[0.0,1.221,11.26,1.221,11.46,2.597,12.76,2.597,13.11,1.107,15.0,1.107],"walk":[0.0,0.0,11.71,-0.0,12.76,-4.442,15.0,-4.442],"crouch":[0.0,0.0,3.46,0.0,5.9,0.28,6.12,0.0,6.34,0.28,6.56,0.0,6.78,0.28,7.0,0.0,7.22,0.28,7.44,0.0,15.0,0.0],"lean":[0.0,0.0,3.46,0.0,5.9,0.12,6.12,0.0,6.34,0.12,6.56,0.0,6.78,0.12,7.0,0.0,7.22,0.12,7.44,0.0,15.0,0.0],"handY":[0.0,0.85,2.96,0.85,3.46,1.88,5.9,0.95,6.12,1.85,6.34,0.95,6.56,1.85,6.78,0.95,7.0,1.85,7.22,0.95,7.44,1.85,7.6,1.88,13.11,1.88,13.26,1.28,13.7,1.28,14.1,1.88,15.0,1.88],"reach":[0.0,0.03,2.96,0.03,3.46,0.12,5.9,0.3,6.12,0.14,6.34,0.3,6.56,0.14,6.78,0.3,7.0,0.14,7.22,0.3,7.44,0.14,7.6,0.12,13.11,0.12,13.26,0.3,13.7,0.3,14.1,0.12,15.0,0.12],"wave":[0.0,0.0,2.96,0.0,3.46,0.6,5.9,0.0,6.12,0.8,6.34,0.0,6.56,0.8,6.78,0.0,7.0,0.8,7.22,0.0,7.44,0.8,7.6,0.6,13.11,0.6,13.26,1.0,13.7,1.0,14.1,0.6,15.0,0.6],"hold":[0.0,0.0]}}],"result":"win","mix":false},"applause":{"dir":"in","extra":2.4,"len":13.52,"label":"PODIUM CREW","actors":[{"prop":"none","lin":0,"ch":{"x":[0.0,2.2,10.37,2.2,10.82,2.8,13.12,2.8],"z":[0.0,5.0,10.37,5.0,10.82,4.35,13.12,4.35],"yaw":[0.0,-1.221,10.02,-1.221,10.12,2.396,10.82,2.396,11.17,2.447,13.12,2.447],"walk":[0.0,0.0,10.37,0.0,10.82,-0.884,11.17,-0.885,13.12,-0.885],"crouch":[0.0,0.0,13.12,0.0],"lean":[0.0,0.0,11.17,0.0,11.22,0.08,11.42,0.1,11.82,0.0,13.12,0.0],"handY":[0.0,0.85,2.6,0.85,3.0,1.28,9.82,1.28,10.02,0.85,11.17,0.85,11.22,1.62,11.42,1.36,11.82,1.28,13.12,1.28],"reach":[0.0,0.03,2.6,0.03,3.0,0.3,9.82,0.3,10.02,0.03,11.17,0.03,11.22,0.5,11.42,0.52,11.82,0.3,13.12,0.3],"wave":[0.0,0.0,2.6,0.0,3.0,1.0,9.82,1.0,10.02,0.0,11.42,0.0,11.82,1.0,13.12,1.0],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,3.0,10.27,3.0,11.32,1.6,13.12,1.6],"z":[0.0,4.1,10.27,4.1,11.32,0.25,13.12,0.25],"yaw":[0.0,-1.221,9.97,-1.221,10.02,-2.793,11.32,-2.793,11.67,-1.571,13.12,-1.571],"walk":[0.0,0.0,10.27,0.0,11.32,-4.097,13.12,-4.097],"crouch":[0.0,0.0,13.12,0.0],"lean":[0.0,0.0,11.67,0.0,11.82,0.08,12.07,0.1,12.52,0.0,13.12,0.0],"handY":[0.0,0.85,2.7,0.85,3.1,1.28,9.82,1.28,9.97,0.85,11.67,0.85,11.82,1.62,12.07,1.36,12.52,1.62,13.12,1.62],"reach":[0.0,0.03,2.7,0.03,3.1,0.3,9.82,0.3,9.97,0.03,11.67,0.03,11.82,0.5,12.07,0.52,12.52,0.25,13.12,0.25],"wave":[0.0,0.0,2.7,0.0,3.1,1.0,9.82,1.0,9.97,0.0,13.12,0.0],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,3.8,10.37,3.8,10.82,3.3,13.12,3.3],"z":[0.0,3.2,10.37,3.2,10.82,3.75,13.12,3.75],"yaw":[0.0,-1.221,10.02,-1.221,10.12,-0.738,10.82,-0.738,11.17,-0.695,13.12,-0.695],"walk":[0.0,0.0,10.37,0.0,10.82,-0.743,13.12,-0.743],"crouch":[0.0,0.0,13.12,0.0],"lean":[0.0,0.0,11.17,0.0,11.22,0.08,11.42,0.1,11.82,0.0,13.12,0.0],"handY":[0.0,0.85,2.8,0.85,3.2,1.28,9.82,1.28,10.02,0.85,11.17,0.85,11.22,1.62,11.42,1.36,11.82,1.28,13.12,1.28],"reach":[0.0,0.03,2.8,0.03,3.2,0.3,9.82,0.3,10.02,0.03,11.17,0.03,11.22,0.5,11.42,0.52,11.82,0.3,13.12,0.3],"wave":[0.0,0.0,2.8,0.0,3.2,1.0,9.82,1.0,10.02,0.0,11.42,0.0,11.82,1.0,13.12,1.0],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-2.2,10.67,-2.2,11.12,-2.8,13.42,-2.8],"z":[0.0,5.0,10.67,5.0,11.12,4.35,13.42,4.35],"yaw":[0.0,1.221,10.32,1.221,10.42,-2.396,11.12,-2.396,11.47,-2.447,13.42,-2.447],"walk":[0.0,0.0,10.67,0.0,11.12,-0.884,11.47,-0.885,13.42,-0.885],"crouch":[0.0,0.0,13.42,0.0],"lean":[0.0,0.0,11.47,0.0,11.52,0.08,11.72,0.1,12.12,0.0,13.42,0.0],"handY":[0.0,0.85,2.6,0.85,3.0,1.28,10.12,1.28,10.32,0.85,11.47,0.85,11.52,1.62,11.72,1.36,12.12,1.28,13.42,1.28],"reach":[0.0,0.03,2.6,0.03,3.0,0.3,10.12,0.3,10.32,0.03,11.47,0.03,11.52,0.5,11.72,0.52,12.12,0.3,13.42,0.3],"wave":[0.0,0.0,2.6,0.0,3.0,1.0,10.12,1.0,10.32,0.0,11.72,0.0,12.12,1.0,13.42,1.0],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-3.0,10.57,-3.0,11.62,-1.6,13.42,-1.6],"z":[0.0,4.1,10.57,4.1,11.62,0.25,13.42,0.25],"yaw":[0.0,1.221,10.27,1.221,10.32,2.793,11.62,2.793,11.97,1.571,13.42,1.571],"walk":[0.0,0.0,10.57,0.0,11.62,-4.097,13.42,-4.097],"crouch":[0.0,0.0,13.42,0.0],"lean":[0.0,0.0,11.97,0.0,12.12,0.08,12.37,0.1,12.82,0.0,13.42,0.0],"handY":[0.0,0.85,2.7,0.85,3.1,1.28,10.12,1.28,10.27,0.85,11.97,0.85,12.12,1.62,12.37,1.36,12.82,1.62,13.42,1.62],"reach":[0.0,0.03,2.7,0.03,3.1,0.3,10.12,0.3,10.27,0.03,11.97,0.03,12.12,0.5,12.37,0.52,12.82,0.25,13.42,0.25],"wave":[0.0,0.0,2.7,0.0,3.1,1.0,10.12,1.0,10.27,0.0,13.42,0.0],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-3.8,10.67,-3.8,11.12,-3.3,13.42,-3.3],"z":[0.0,3.2,10.67,3.2,11.12,3.75,13.42,3.75],"yaw":[0.0,1.221,10.32,1.221,10.42,0.738,11.12,0.738,11.47,0.695,13.42,0.695],"walk":[0.0,0.0,10.67,0.0,11.12,-0.743,13.42,-0.743],"crouch":[0.0,0.0,13.42,0.0],"lean":[0.0,0.0,11.47,0.0,11.52,0.08,11.72,0.1,12.12,0.0,13.42,0.0],"handY":[0.0,0.85,2.8,0.85,3.2,1.28,10.12,1.28,10.32,0.85,11.47,0.85,11.52,1.62,11.72,1.36,12.12,1.28,13.42,1.28],"reach":[0.0,0.03,2.8,0.03,3.2,0.3,10.12,0.3,10.32,0.03,11.47,0.03,11.52,0.5,11.72,0.52,12.12,0.3,13.42,0.3],"wave":[0.0,0.0,2.8,0.0,3.2,1.0,10.12,1.0,10.32,0.0,11.72,0.0,12.12,1.0,13.42,1.0],"hold":[0.0,0.0]}}],"result":"podium","mix":false},"recover":{"dir":"in","extra":3.0,"len":17.06,"label":"RECOVERY CREW","actors":[{"prop":"none","lin":1,"ch":{"x":[0.0,-17.9,1.833,-17.898,1.917,-17.873,2.0,-17.821,2.083,-17.743,2.167,-17.64,2.25,-17.513,2.333,-17.362,2.417,-17.188,2.5,-16.992,2.667,-16.538,2.833,-16.005,2.917,-15.712,3.083,-15.075,3.25,-14.376,3.417,-13.621,3.667,-12.4,3.917,-11.092,4.25,-9.249,4.75,-6.381,5.083,-4.476,5.333,-3.087,5.583,-1.758,5.833,-0.511,6.0,0.265,6.167,0.988,6.333,1.652,6.5,2.251,6.583,2.523,6.75,3.011,6.833,3.225,7.0,3.588,7.083,3.735,7.167,3.859,7.25,3.958,7.333,4.031,7.417,4.079,7.52,4.1,8.25,4.099,8.417,4.053,8.583,3.943,8.75,3.777,8.917,3.562,9.167,3.169,9.667,2.291,9.833,2.028,10.0,1.807,10.167,1.643,10.333,1.55,10.417,1.532,10.5,1.536,10.583,1.56,10.75,1.65,13.6,1.65,13.667,1.668,13.75,1.738,13.833,1.855,14.0,2.175,14.167,2.495,14.25,2.612,14.333,2.682,14.4,2.7,17.06,2.7],"z":[0.0,11.35,8.333,11.346,8.583,11.304,8.833,11.206,9.0,11.098,9.167,10.946,9.333,10.744,9.5,10.485,9.667,10.167,9.833,9.788,10.0,9.355,10.167,8.874,10.5,7.822,10.667,7.284,10.75,6.98,11.167,5.033,11.417,3.911,11.583,3.196,11.833,2.192,12.0,1.577,12.167,1.015,12.333,0.511,12.5,0.073,12.583,-0.119,12.75,-0.446,12.833,-0.578,12.917,-0.689,13.0,-0.778,13.083,-0.843,13.167,-0.884,13.25,-0.9,13.667,-0.907,13.833,-0.978,14.167,-1.222,14.333,-1.293,17.06,-1.3],"yaw":[0.0,0.871,7.62,0.871,7.667,0.84,7.75,0.642,7.833,0.3,8.0,-0.492,8.083,-0.766,8.167,-0.871,8.5,-0.899,8.833,-1.0,9.167,-1.164,9.583,-1.441,10.083,-1.851,10.667,-2.387,10.75,-2.442,14.417,-2.438,14.5,-2.314,14.583,-2.063,14.667,-1.788,14.75,-1.604,14.8,-1.571,17.06,-1.571],"walk":[0.0,0.0,1.833,-0.002,1.917,-0.021,2.0,-0.06,2.167,-0.199,2.333,-0.412,2.5,-0.694,2.667,-1.042,2.833,-1.449,3.0,-1.911,3.167,-2.423,3.417,-3.273,3.667,-4.206,3.917,-5.207,4.25,-6.617,5.083,-10.268,5.417,-11.674,5.667,-12.672,5.833,-13.3,6.083,-14.175,6.25,-14.706,6.417,-15.19,6.583,-15.621,6.75,-15.994,6.917,-16.304,7.083,-16.547,7.25,-16.718,7.333,-16.774,7.5,-16.826,8.333,-16.836,8.583,-16.92,8.833,-17.084,9.083,-17.319,9.333,-17.615,9.583,-17.965,9.917,-18.496,10.333,-19.235,10.667,-19.859,10.75,-20.06,11.167,-21.549,11.417,-22.408,11.667,-23.218,11.917,-23.962,12.083,-24.413,12.25,-24.821,12.417,-25.182,12.583,-25.49,12.75,-25.74,12.917,-25.926,13.083,-26.043,13.25,-26.087,13.667,-26.081,13.833,-26.015,14.167,-25.789,14.333,-25.723,17.06,-25.717],"crouch":[0.0,0.12,13.4,0.12,13.5,0.0,14.8,0.0,15.2,0.04,17.0,0.04],"lean":[0.0,0.28,7.52,0.28,7.62,0.1,8.17,0.28,13.4,0.28,13.5,0.0,14.8,0.0,15.2,0.1,17.0,0.1],"handY":[0.0,0.95,13.4,0.95,13.5,0.85,14.8,0.85,15.2,0.8,17.0,0.8],"reach":[0.0,0.6,7.52,0.6,7.62,0.3,8.17,0.6,13.4,0.6,13.5,0.03,14.8,0.03,15.2,0.05,17.0,0.05],"wave":[0.0,0.0,17.0,0.0],"hold":[0.0,0.0]}},{"prop":"none","lin":1,"ch":{"x":[0.0,-17.9,1.833,-17.898,1.917,-17.873,2.0,-17.821,2.083,-17.743,2.167,-17.64,2.25,-17.513,2.333,-17.362,2.417,-17.188,2.5,-16.992,2.667,-16.538,2.833,-16.005,2.917,-15.712,3.083,-15.075,3.25,-14.376,3.417,-13.621,3.667,-12.4,3.917,-11.092,4.25,-9.249,4.75,-6.381,5.083,-4.476,5.333,-3.087,5.583,-1.758,5.833,-0.511,6.0,0.265,6.167,0.988,6.333,1.652,6.5,2.251,6.583,2.523,6.75,3.011,6.833,3.225,7.0,3.588,7.083,3.735,7.167,3.859,7.25,3.958,7.333,4.031,7.417,4.079,7.52,4.1,8.25,4.098,8.333,4.069,8.417,4.006,8.5,3.912,8.583,3.788,8.667,3.635,8.75,3.455,8.833,3.249,8.917,3.02,9.083,2.5,9.25,1.915,9.75,0.031,9.833,-0.262,10.0,-0.793,10.083,-1.023,10.167,-1.225,10.25,-1.396,10.333,-1.532,10.417,-1.631,10.5,-1.691,10.583,-1.711,10.75,-1.65,13.6,-1.65,13.667,-1.668,13.75,-1.738,13.833,-1.855,14.0,-2.175,14.167,-2.495,14.25,-2.612,14.333,-2.682,14.4,-2.7,17.06,-2.7],"z":[0.0,14.65,8.333,14.646,8.583,14.6,8.75,14.53,8.917,14.412,9.083,14.228,9.167,14.105,9.25,13.959,9.333,13.789,9.417,13.591,9.5,13.366,9.583,13.111,9.667,12.826,9.75,12.51,9.833,12.165,9.917,11.79,10.0,11.387,10.167,10.505,10.333,9.538,10.5,8.514,10.667,7.464,10.75,6.98,11.167,5.033,11.417,3.911,11.583,3.196,11.833,2.192,12.0,1.577,12.167,1.015,12.333,0.511,12.5,0.073,12.583,-0.119,12.75,-0.446,12.833,-0.578,12.917,-0.689,13.0,-0.778,13.083,-0.843,13.167,-0.884,13.25,-0.9,13.667,-0.907,13.833,-0.978,14.167,-1.222,14.333,-1.293,17.06,-1.3],"yaw":[0.0,2.271,7.62,2.271,7.667,2.302,7.75,2.5,7.833,2.841,8.0,3.633,8.083,3.908,8.167,4.012,8.5,3.984,8.833,3.883,9.167,3.719,9.583,3.442,10.083,3.033,10.667,2.496,10.75,2.442,14.417,2.438,14.5,2.314,14.583,2.063,14.667,1.788,14.75,1.604,14.8,1.571,17.06,1.571],"walk":[0.0,0.0,1.833,-0.002,1.917,-0.021,2.0,-0.06,2.167,-0.199,2.333,-0.412,2.5,-0.694,2.667,-1.042,2.833,-1.449,3.0,-1.911,3.167,-2.423,3.417,-3.273,3.667,-4.206,3.917,-5.207,4.25,-6.617,5.083,-10.268,5.417,-11.674,5.667,-12.672,5.833,-13.3,6.083,-14.175,6.25,-14.706,6.417,-15.19,6.583,-15.621,6.75,-15.994,6.917,-16.304,7.083,-16.547,7.25,-16.718,7.333,-16.774,7.5,-16.826,8.25,-16.828,8.333,-16.853,8.417,-16.906,8.5,-16.987,8.583,-17.093,8.667,-17.224,8.75,-17.38,8.917,-17.76,9.0,-17.982,9.167,-18.486,9.333,-19.064,9.417,-19.377,9.583,-20.05,9.75,-20.776,9.917,-21.548,10.167,-22.775,10.5,-24.5,10.667,-25.383,10.75,-25.783,11.167,-27.272,11.417,-28.13,11.667,-28.94,11.833,-29.445,12.083,-30.136,12.25,-30.544,12.417,-30.905,12.583,-31.213,12.75,-31.462,12.917,-31.649,13.083,-31.766,13.25,-31.81,13.667,-31.803,13.833,-31.737,14.167,-31.512,14.333,-31.446,17.06,-31.439],"crouch":[0.0,0.12,13.4,0.12,13.5,0.0,14.8,0.0,15.2,0.04,17.0,0.04],"lean":[0.0,0.28,7.52,0.28,7.62,0.1,8.17,0.28,13.4,0.28,13.5,0.0,14.8,0.0,15.2,0.1,17.0,0.1],"handY":[0.0,0.95,13.4,0.95,13.5,0.85,14.8,0.85,15.2,0.8,17.0,0.8],"reach":[0.0,0.6,7.52,0.6,7.62,0.3,8.17,0.6,13.4,0.6,13.5,0.03,14.8,0.03,15.2,0.05,17.0,0.05],"wave":[0.0,0.0,17.0,0.0],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-2.7,13.85,-2.7,14.6,-0.7,16.8,-0.7],"z":[0.0,4.3,13.85,4.3,14.6,3.75,16.8,3.75],"yaw":[0.0,0.3,6.9,0.3,9.5,0.9,11.6,2.4,13.0,2.4,13.6,1.839,14.6,1.839,14.95,2.957,16.8,2.957],"walk":[0.0,0.0,13.85,0.0,14.6,-2.074,16.8,-2.074],"crouch":[0.0,0.0,14.95,0.0,15.0,0.34,16.4,0.34,16.8,0.0],"lean":[0.0,0.0,6.4,0.0,6.9,0.04,12.7,0.04,13.0,0.0,14.95,0.0,15.0,0.26,16.4,0.26,16.8,0.0],"handY":[0.0,0.85,6.4,0.85,6.9,1.5,12.7,1.5,13.0,1.62,14.95,1.62,15.0,0.5,16.4,0.5,16.8,0.85],"reach":[0.0,0.03,6.4,0.03,6.9,0.45,12.7,0.45,13.0,0.25,14.95,0.25,15.0,0.46,16.4,0.46,16.8,0.03],"wave":[0.0,0.0,6.4,0.0,6.9,1.0,12.7,1.0,13.0,0.0,14.95,0.0,15.0,0.2,16.4,0.2,16.8,0.0],"hold":[0.0,0.0]}},{"prop":"tablet","lin":0,"ch":{"x":[0.0,-3.6,13.95,-3.6,15.0,-1.6,17.0,-1.6],"z":[0.0,2.4,13.95,2.4,15.0,0.3,17.0,0.3],"yaw":[0.0,2.071,13.4,2.071,13.7,2.381,15.0,2.381,15.35,1.571,17.0,1.571],"walk":[0.0,0.0,13.95,0.0,15.0,-2.9,17.0,-2.9],"crouch":[0.0,0.0,13.4,0.0],"lean":[0.0,0.06,15.35,0.06,15.4,0.24,16.6,0.24,17.0,0.06],"handY":[0.0,1.12,15.35,1.12,15.4,1.08],"reach":[0.0,0.32,15.35,0.32,15.4,0.36],"wave":[0.0,0.0,13.4,0.0],"hold":[0.0,1.0,13.4,1.0]}}],"result":"dnf","mix":false},"console":{"dir":"in","extra":3.6,"len":12.3,"label":"CONSOLATION CREW","actors":[{"prop":"none","lin":0,"ch":{"x":[0.0,2.2,11.8,2.2],"z":[0.0,5.0,11.8,5.0],"yaw":[0.0,-1.221,11.8,-1.221],"walk":[0.0,0.0,11.8,0.0],"crouch":[0.0,0.0,9.0,0.0,9.5,0.04,10.9,0.04,11.2,0.0,11.8,0.04],"lean":[0.0,0.0,9.0,0.0,9.5,0.1,10.9,0.1,11.2,0.0,11.8,0.1],"handY":[0.0,0.85,4.6,0.85,5.0,1.28,9.0,1.28,9.5,0.8,10.9,0.8,11.2,1.28,11.8,0.8],"reach":[0.0,0.03,4.6,0.03,5.0,0.3,9.0,0.3,9.5,0.05,10.9,0.05,11.2,0.3,11.8,0.05],"wave":[0.0,0.0,4.6,0.0,5.0,0.35,9.0,0.35,9.5,0.0,10.9,0.0,11.2,0.35,11.8,0.0],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,-2.2,11.8,-2.2],"z":[0.0,5.0,11.8,5.0],"yaw":[0.0,1.221,11.8,1.221],"walk":[0.0,0.0,11.8,0.0],"crouch":[0.0,0.0,9.0,0.0,9.5,0.04,10.9,0.04,11.2,0.0,11.8,0.04],"lean":[0.0,0.0,9.0,0.0,9.5,0.1,10.9,0.1,11.2,0.0,11.8,0.1],"handY":[0.0,0.85,4.6,0.85,5.0,1.28,9.0,1.28,9.5,0.8,10.9,0.8,11.2,1.28,11.8,0.8],"reach":[0.0,0.03,4.6,0.03,5.0,0.3,9.0,0.3,9.5,0.05,10.9,0.05,11.2,0.3,11.8,0.05],"wave":[0.0,0.0,4.6,0.0,5.0,0.35,9.0,0.35,9.5,0.0,10.9,0.0,11.2,0.35,11.8,0.0],"hold":[0.0,0.0]}},{"prop":"none","lin":0,"ch":{"x":[0.0,3.6,9.35,3.6,10.2,1.55,12.2,1.55],"z":[0.0,1.4,9.35,1.4,10.2,0.45,12.2,0.45],"yaw":[0.0,-1.571,9.0,-1.571,9.1,-2.005,10.2,-2.005,10.55,-1.571,12.2,-1.571],"walk":[0.0,0.0,9.35,0.0,10.2,-2.259,12.2,-2.259],"crouch":[0.0,0.0,10.55,0.0,10.7,0.05,11.9,0.05,12.2,0.04],"lean":[0.0,0.0,10.55,0.0,10.7,0.36,11.9,0.36,12.2,0.1],"handY":[0.0,0.85,10.55,0.85,10.7,1.02,11.9,1.02,12.2,0.8],"reach":[0.0,0.03,10.55,0.03,10.7,0.58,11.9,0.58,12.2,0.05],"wave":[0.0,0.0,12.2,0.0],"hold":[0.0,0.0]}},{"prop":"tablet","lin":0,"ch":{"x":[0.0,-3.6,9.25,-3.6,10.3,-1.6,12.2,-1.6],"z":[0.0,-2.2,9.25,-2.2,10.3,0.1,12.2,0.1],"yaw":[0.0,1.571,9.0,0.716,10.3,0.716,10.65,1.571,12.2,1.571],"walk":[0.0,0.0,9.25,0.0,10.3,-3.048,12.2,-3.048],"crouch":[0.0,0.0,9.0,0.0],"lean":[0.0,0.06,10.65,0.06,10.8,0.3,11.9,0.3,12.2,0.06],"handY":[0.0,1.12,10.65,1.12,10.8,0.98,11.9,0.98,12.2,1.12],"reach":[0.0,0.32,10.65,0.32,10.8,0.3,11.9,0.3,12.2,0.32],"wave":[0.0,0.0,9.0,0.0],"hold":[0.0,1.0,9.0,1.0]}}],"result":"finish","mix":false}};
  // @blender-choreo:end
  // Clip playback shares the lazy load with its keys. Bind the garage
  // dependencies on first use so the data can arrive before the renderer.
  function makeCrew({ block, tube }, { acc, place, mul }, keys, actors, value) {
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
        if (a.prop === "tablet") {
          // Follow the sternum while bending. Ease through the clearance
          // limit so both palms and the case stay on the same trajectory.
          const clearance = .264 + .83*o.lean, delta = o.reach-clearance;
          o.reach = clearance + .5*(delta+Math.sqrt(delta*delta+.0016));
        }
        o.radio = o.prop === "tablet" ? "engineer" :
          (id==="debrief" && i===3 || id==="sendoff" && i===2 || id==="pushout" && i===2) ? "chief" : null;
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
            o.ear = o.signalArm ? -o.signalArm : lead;
            o.listen = ramp(u/.53)*(1-ramp((u-.98-.04*i)/.54));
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
      return {trolley,axle,cooler,rotor,staff:actors(2)};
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
          const c=Math.cos(spin),s=Math.sin(spin);
          for(let k=0;k<3;k++){
            const x=m[k],y=m[k+4];
            m[k]=x*c+y*s;m[k+4]=y*c-x*s;
          }
          gfx.draw(p.rotor,m,opts);
        }
      }
      return 2;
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
        for(const k of ["cooler","trolley","axle","rotor"])gfx.freeMesh(p[k]);
        return 9;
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
        const c = Math.cos(a.yaw), s = Math.sin(a.yaw), hx = a.x + s * a.reach, hz = a.z + c * a.reach;
        if (a.prop === "gun") put(props, gfx, props.gun, hx, a.handY, hz, a.yaw, parent, opts);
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
      return n + (parent ? 0 : support(body,props,gfx,id,t,side,calm,opts));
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
  return Object.freeze({ RIGS, CLIPS, makeCrew, crewTime, rigData, rigSample });
})();
