// Available only to the editor and hosted Library. No project or file identifiers.
function libraryPreference(key,view){
  try{
    if(view)localStorage.setItem(key,view);
    else return localStorage.getItem(key);
  }catch{
    // Storage may be disabled. The current page still remembers the choice.
  }
}
